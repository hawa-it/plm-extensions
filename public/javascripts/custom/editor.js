// Shows the Requirement ID (field ID) next to the hierarchy number on each row of the Content Editor.
// insertContentEditorElement (apps/editor.js) does not render this field by default, so it is
// wrapped here rather than modifying the core app file. data.ID is populated automatically as long
// as the field ID is included in the "Requirements Overview" BOM view.
const baseInsertContentEditorElement = insertContentEditorElement;

insertContentEditorElement = function(elemPrevious, link, number, revision, parent, edge, level, data) {

    const elemTop = baseInsertContentEditorElement(elemPrevious, link, number, revision, parent, edge, level, data);

    const requirementId = data && data.ID;

    if(!isBlank(requirementId)) {
        $('<div></div>')
            .addClass('editor-item-id')
            .html(requirementId)
            .insertAfter(elemTop.find('.editor-item-number'));
    }

    // A genuinely new, blank child requirement - "+Click to insert next" always calls this
    // with link and data both null (unlike reused/copied/tree-populated rows, which always
    // carry one or the other). Offer a REQ CATEGORY choice here since createNewItems()
    // otherwise always applies the same fixed default (see the core file change next to it).
    if(isBlank(link) && isBlank(data)) {
        setRequirementCategoryOption(elemTop);
    }

    return elemTop;

};

function setRequirementCategoryOption(elemTop, originalCategoryLink) {

    if(isBlank(config.wsMain.newChildCategoryChoices)) return;

    const elemSelect = $('<select></select>')
        .addClass('editor-template-action')
        .addClass('action-reuse')
        .addClass('req-category-select')
        .attr('title', 'REQ CATEGORY for this new requirement')
        .appendTo(elemTop.find('.editor-item-header'));

    for(let choice of config.wsMain.newChildCategoryChoices) {
        elemSelect.append($('<option></option>').attr('value', choice.link).html(choice.label));
    }

    // When copying an existing item (setReuseCopyOption below), default to its actual REQ
    // CATEGORY rather than always the first configured choice - but only if that value is one
    // of the choices actually offered here (e.g. a copied Specification has no match, so it
    // falls back to the normal default).
    const hasMatch = !isBlank(originalCategoryLink) && config.wsMain.newChildCategoryChoices.some(function(choice) {
        return choice.link === originalCategoryLink;
    });
    if(hasMatch) elemSelect.val(originalCategoryLink);

    elemTop.attr('data-req-category-link', elemSelect.val());

    elemSelect.on('change', function() {
        elemTop.attr('data-req-category-link', $(this).val());
    });

}

// Adds a "This Structure" tab to Add From Library, so nodes already part of the currently
// open structure can be browsed and reused (dragged) elsewhere within the same structure -
// the built-in Search/Views/Bookmarks/Recents tabs only cover items outside the open structure.
$(document).ready(function() {

    $('<option></option>')
        .attr('value', 'structure')
        .html('This Structure')
        .appendTo('#add-select');

    $('<div></div>')
        .addClass('panel-content')
        .addClass('surface-level-2')
        .addClass('no-scrollbar')
        .addClass('hidden')
        .attr('id', 'add-structure')
        .appendTo('#add');

});

const baseSetAddExistingPanel = setAddExistingPanel;

setAddExistingPanel = function() {

    if($('#add-select').val() === 'structure') {

        $('#add .panel-content').addClass('hidden');

        insertBOM(links.root, {
            id             : 'add-structure',
            headerLabel    : 'This Structure',
            bomViewName    : config.wsMain.bomViewName,
            fieldsIn       : [ 'Title' ],
            hideTreeHeader : true,
            hideDescriptor : false,
            dragable       : (editMode !== 'template'),
            onDragStart    : 'onDragStart(event)',
            onDragEnd      : 'onAddDragEnd(event)'
        });

        $('#add-structure').removeClass('hidden');

    } else baseSetAddExistingPanel();

};

// Marks reused items (same REUSED field the Content Editor already checks) with a color
// accent in the Navigator tree, so multi-use requirements are visible without opening them.
// Also appends the Related Specification info (set by setRelatedSpecificationInfo below) into
// the header title line - it has to happen here rather than where it's first determined, since
// openEditor() overwrites #header-subtitle's content with .html(...) afterwards, which would
// wipe out an earlier insertion.
const baseAfterBOMCompletion = afterBOMCompletion;

afterBOMCompletion = function(id, data) {

    baseAfterBOMCompletion(id, data);

    markReusedItemsInNavigator();

    if((id === 'tree') && !isBlank(relatedSpecificationInfo)) {

        $('#header-subtitle').find('.related-specification').remove();

        const elemInfo = $('<span></span>')
            .addClass('related-specification')
            .html(' / ' + relatedSpecificationInfo.title)
            .appendTo('#header-subtitle');

        if(!isBlank(relatedSpecificationInfo.link)) {
            elemInfo.addClass('link').click(function(e) {
                e.stopPropagation();
                openItemByLink(relatedSpecificationInfo.link);
            });
        }

    }

};

function markReusedItemsInNavigator() {

    $('#tree').find('.tree-item-reused').removeClass('tree-item-reused').removeAttr('title');

    for(let index = 1; index < bomPartsList.length; index++) {

        let bomPart  = bomPartsList[index];
        let isReused = !isBlank(bomPart.details) && (bomPart.details[config.wsMain.itemsReused.fieldId] == config.wsMain.itemsReused.value);

        if(isReused) {
            $('#tree').find('.tree-item').eq(index - 1)
                .addClass('tree-item-reused')
                .attr('title', config.wsMain.itemsReused.title || 'Reused');
        }

    }

}

// Reused sync: REUSED is only ever set going forward by this app's own drag-and-drop
// reuse flow (see onEditorDrop / editExistingItems), so it won't reflect items that ended up
// linked in multiple places some other way. This lets the user manually reconcile REUSED
// against Fusion Manage's actual where-used count for every item in the open structure -
// deliberately not done automatically on every load, since that would mean one extra request
// per item (this structure alone has dozens). Started by the combined "Sync" button together
// with the specification sync (see runSync at the end of this file); reports through callback.
$(document).ready(function() {

    const labels = getSyncLabels();

    $('<div></div>')
        .attr('id', 'button-sync')
        .addClass('button')
        .attr('title', labels.tooltip)
        .text(labels.button)
        .insertBefore('#header-avatar')
        .click(function() {
            runSync();
        });

});

function syncReusedStatus(callback) {

    const items     = bomPartsList.slice(1).filter(function(bomPart) { return !isBlank(bomPart.link); });
    const batchSize = 5;

    let index        = 0;
    let countUpdated = 0;

    if(items.length === 0) { callback('Reused: no items to check.'); return; }

    function processBatch() {

        if(index >= items.length) {

            markReusedItemsInNavigator();
            callback('Reused: ' + countUpdated + ' of ' + items.length + ' item(s) updated.');
            return;

        }

        const batch = items.slice(index, index + batchSize);
        index += batch.length;

        const requests = batch.map(function(bomPart) {
            return $.get('/plm/details', { link : bomPart.link });
        });

        Promise.all(requests).then(function(responses) {

            const updateRequests = [];

            for(let i = 0; i < responses.length; i++) {

                const response = responses[i];
                const bomPart  = batch[i];

                if(response.error) continue;

                const isReusedActual = (response.data.whereUsed.count.value > 1);
                const isReusedField  = (bomPart.details[config.wsMain.itemsReused.fieldId] == config.wsMain.itemsReused.value);

                if(isReusedActual !== isReusedField) {

                    const newValue = isReusedActual ? config.wsMain.itemsReused.value : '';

                    updateRequests.push($.post('/plm/edit', {
                        link     : bomPart.link,
                        sections : config.wsMain.sections,
                        fields   : [{ fieldId : config.wsMain.itemsReused.fieldId, value : newValue }]
                    }));

                    bomPart.details[config.wsMain.itemsReused.fieldId] = newValue;
                    countUpdated++;

                }

            }

            Promise.all(updateRequests).then(processBatch);

        });

    }

    processBatch();

}

// insertMatchingBOMTreeNode (apps/editor.js) only gives the Navigator row a bare title, so a
// freshly reused item shows up there without its ID or reused marking until a full page
// refresh re-fetches the tree from the BOM view. Fix it in place instead: the Content Editor
// row built just before this runs (see onEditorDrop) already carries both, via the
// insertContentEditorElement wrap above and setReusedStatus in the core file, so mirror them
// onto the matching tree row directly rather than doing a disruptive full-editor refresh.
const baseInsertMatchingBOMTreeNode = insertMatchingBOMTreeNode;

insertMatchingBOMTreeNode = function(elemEditor, elemPrevious) {

    baseInsertMatchingBOMTreeNode(elemEditor, elemPrevious);

    const elemTreeItem = $('#tree-tbody').find('.id-' + elemEditor.attr('data-id')).first();

    const requirementId = elemEditor.find('.editor-item-id').first().html();

    const elemTitleCell = elemTreeItem.find('.tree-column-title');

    $('<span></span>')
        .addClass('tree-column-title-id')
        .html(isBlank(requirementId) ? '' : (requirementId + ' - '))
        .prependTo(elemTitleCell);

    // genTreeRow only gets a title, no field data, so the TITLE column of the BOM view stays
    // empty (the title lands in the descriptor column instead). Fill it from the editor row, as
    // text node since titles are user input. Rows inserted blank get it later by typing
    // (updateTreeItemTitle).
    const title = elemEditor.find('.editor-item-title').val();

    if(!isBlank(title) && (elemTitleCell.children('.tree-column-title-id').length === elemTitleCell.contents().length)) {
        elemTitleCell.append(document.createTextNode(title));
    }

    if(elemEditor.hasClass('reused')) {
        elemTreeItem.addClass('tree-item-reused').attr('title', config.wsMain.itemsReused.title || 'Reused');
    }

};

// storeNewBOMEdgeId (framework/utils.js) unconditionally does response.data.split(...) for
// every '/bom-add' response, assuming success (a string link). On a failed add - e.g.
// error.bom.duplicate, where response.data is the error array instead - this throws, which
// aborts the rest of the elements loop (leaving their 'link' pending class stuck) and skips
// the editBOMLinks() recursion that follows it. The stuck item then gets retried and fails
// with the same "Item already exists" error on every subsequent save, even after being fixed
// or removed. Full replacement (not a wrap) since the fix is inside the existing loop, not
// addable before/after it.
storeNewBOMEdgeId = function(action, elements, responses) {

    let index = 0;

    for(let element of elements) {

        let response = responses[index++];

        if((response.url === '/bom-add') && !response.error) {
            const edgeId = response.data.split('/bom-items/')[1];
            element.attr('data-parent', response.params.linkParent);
            element.attr('data-edgeid', edgeId);
        }

        element.removeClass(action.className);

    }

};

// Adds a drag handle to pinned items so they can be dragged into the Content Editor (reused)
// the same way library search results are - dropped onto a "Click to insert next" strip,
// handled by the existing onEditorDrop. Only the small handle icon is made draggable, not the
// whole pin card, since the card also hosts live-editable title/description fields (see
// togglePin/pinUpdateEditor in the core file) that a fully draggable container would interfere
// with (a click-and-drag gesture to select text would be read as starting a native drag).
const baseTogglePin = togglePin;

togglePin = function(elemClicked) {

    const elemEditor = elemClicked.closest('.editor-item');
    const willPin     = !elemEditor.hasClass('pinned');

    baseTogglePin(elemClicked);

    if(willPin) {

        const id      = elemEditor.attr('data-id');
        const elemPin = $('#pins-content').find('.pin.id-' + id);

        elemPin.addClass('content-item');

        $('<div></div>').prependTo(elemPin.find('.editor-item-actions'))
            .addClass('button')
            .addClass('icon')
            .addClass('icon-swap')
            .addClass('pin-drag-handle')
            .attr('title', 'Drag to insert this item elsewhere in the Content Editor')
            .attr('draggable', 'true')
            .attr('ondragstart', 'onDragStart(event)')
            .attr('ondragend', 'onAddDragEnd(event)');

    }

};

// Called from onEditorDrop (apps/editor.js) right after a dragged library/pin item is
// inserted, offering the same Reuse/Copy choice template mode already has per row (see
// .template-action there) - just simplified to two options and reusing its existing
// action-reuse/action-clone styling. "Reuse" is the default (today's behaviour: link to the
// same item). Switching to "Copy" clears data-link, which is enough for the existing
// saveChanges() classification to treat the row as a brand-new item and route it through
// createNewItems() instead of the link/reuse flow - the same mechanism template mode's own
// Clone option already relies on, no new save-time logic needed.
//
// A "Copy" is a brand-new item, so it needs the same REQ CATEGORY choice a genuinely new
// child row gets (setRequirementCategoryOption) - without it, createNewItems() (apps/editor.js)
// always fell back to the fixed newChildDefaultValues default (Project), ignoring the source
// item's actual type. Switching back to "Reuse" removes it again, since the original type is
// kept in that case.
function setReuseCopyOption(elemTop, link) {

    elemTop.attr('data-original-link', link);

    const wasPendingReuse = elemTop.hasClass('pending-reuse');
    const elemIdBox       = elemTop.find('.editor-item-id');
    const originalId      = elemIdBox.html();
    const elemTreeId      = $('#tree-tbody').find('.id-' + elemTop.attr('data-id')).find('.tree-column-title-id');
    const originalTreeId  = elemTreeId.html();

    const elemSelect = $('<select></select>')
        .addClass('editor-template-action')
        .addClass('action-reuse')
        .attr('title', 'Reuse links to the same item; Copy creates an independent duplicate')
        .appendTo(elemTop.find('.editor-item-header'));

    elemSelect.append('<option value="reuse">Reuse</option>');
    elemSelect.append('<option value="copy">Copy</option>');

    elemSelect.on('change', function() {

        const isCopy = ($(this).val() === 'copy');

        $(this).removeClass('action-reuse').removeClass('action-clone').addClass(isCopy ? 'action-clone' : 'action-reuse');

        if(isCopy) {

            elemTop.attr('data-link', '');
            elemTop.removeClass('pending-reuse');
            elemTop.removeClass('reused');
            elemTop.find('.editor-item-reuse').remove();
            elemIdBox.html('(new)');
            elemTreeId.html('(new) - ');

            if(elemTop.find('.req-category-select').length === 0) {
                $.get('/plm/details', { link : link }, function(response) {
                    // Guards against a fast Copy -> Reuse -> Copy toggle before this resolves,
                    // and against a duplicate select if that happened more than once.
                    if(elemSelect.val() !== 'copy') return;
                    if(elemTop.find('.req-category-select').length > 0) return;
                    if(response.error) {
                        showErrorMessage('Error', response.message);
                        setRequirementCategoryOption(elemTop);
                        return;
                    }
                    const originalCategoryLink = getSectionFieldValue(response.data.sections, 'REQUIREMENT_TYPE', '');
                    setRequirementCategoryOption(elemTop, originalCategoryLink);
                });
            }

        } else {

            elemTop.attr('data-link', elemTop.attr('data-original-link'));
            elemTop.toggleClass('pending-reuse', wasPendingReuse);
            setEditorItemReused(elemTop);
            elemIdBox.html(originalId);
            elemTreeId.html(originalTreeId);

            elemTop.find('.req-category-select').remove();
            elemTop.removeAttr('data-req-category-link');

        }

    });

}

// storeNewItemLinks (framework/utils.js) only stores the new item's link after creation
// (createNewItems' success path - covers both "Copy" and genuinely new rows), it never
// refreshes what's displayed. A "Copy" row shows the source item's ID until then (cleared to
// "(new)" by setReuseCopyOption above), and a brand-new row never shows an ID at all. Fetch
// and fill in the real one for each newly linked element, targeted rather than a full editor
// refresh (see the reverted editBOMLinks/openEditor attempt earlier).
const baseStoreNewItemLinks = storeNewItemLinks;

storeNewItemLinks = function(action, elements, responses) {

    baseStoreNewItemLinks(action, elements, responses);

    for(let element of elements) {

        const link = element.attr('data-link');

        if(isBlank(link)) continue;

        $.get('/plm/details', { link : link }, function(response) {

            if(response.error) return;

            const requirementId = getSectionFieldValue(response.data.sections, 'ID', '');

            if(isBlank(requirementId)) return;

            let elemIdBox = element.find('.editor-item-id');

            if(elemIdBox.length === 0) {
                elemIdBox = $('<div></div>').addClass('editor-item-id').insertAfter(element.find('.editor-item-number'));
            }

            elemIdBox.html(requirementId);

            updateChapterViewRowId(element, requirementId);

            const elemTreeId = $('#tree-tbody').find('.id-' + element.attr('data-id')).find('.tree-column-title-id');

            if(elemTreeId.length === 0) {
                $('<span></span>').addClass('tree-column-title-id').html(requirementId + ' - ')
                    .prependTo($('#tree-tbody').find('.id-' + element.attr('data-id')).find('.tree-column-title'));
            } else {
                elemTreeId.html(requirementId + ' - ');
            }

        });

    }

};

// Called from apps/editor.js right after links.root is resolved for a sub-item open (see the
// fix above it), using the sections already fetched for that same request - no extra call.
// Records the RELATED SPECIFICATION field (PARENT_SPECIFICATION) so the user can see which
// top-level node the currently open structure belongs to, since opening from deep inside a
// structure no longer makes that obvious just from the header title alone. Only stores the
// value here; the header title doesn't exist yet at this point in the load sequence, so it's
// rendered later by the afterBOMCompletion wrap above once openEditor() has set it.
let relatedSpecificationInfo = null;

function setRelatedSpecificationInfo(sections) {

    const title = getSectionFieldValue(sections, 'PARENT_SPECIFICATION', '', 'title');
    const link  = getSectionFieldValue(sections, 'PARENT_SPECIFICATION', '', 'link');

    relatedSpecificationInfo = isBlank(title) ? null : { title : title, link : link };

}

// Client-side mirror of lib_validateReqLevelHierarchy() in Fusion Manage
// (LIBRARY Scripts/REQ - Validate Requirement.js), which today only runs on the
// SUBMIT_FOR_REVIEW workflow transition of the Requirement Approval - too late to catch a
// wrongly nested item while still editing. Runs the same rank check on every save instead, so
// the same violation ("Component" ranked below its "Stakeholder"/"Product" parent) is caught
// immediately, blocking the save with the same message rather than duplicating the check
// only at approval time.
const baseSaveChanges = saveChanges;

saveChanges = function() {

    if(!isBlank(config.wsMain.reqLevelRank)) {

        const violations = [];

        $('#editor-content').children('.editor-item').not('.deleted').each(function() {

            const elemChild  = $(this);
            const elemParent = getParent(elemChild);

            if(elemParent === null) return;

            const childLevel  = elemChild.find('.field-id-REQ_LEVEL .picklist-input').first().val();
            const parentLevel = elemParent.find('.field-id-REQ_LEVEL .picklist-input').first().val();

            const childRank  = config.wsMain.reqLevelRank[childLevel];
            const parentRank = config.wsMain.reqLevelRank[parentLevel];

            if(isBlank(childRank) || isBlank(parentRank)) return;

            if(childRank < parentRank) {
                violations.push(
                    '"' + elemChild.find('.editor-item-title').val() + '" (' + childLevel + ') darf nicht unterhalb von "' +
                    elemParent.find('.editor-item-title').val() + '" (' + parentLevel + ') stehen.'
                );
            }

        });

        if(violations.length > 0) {
            showErrorMessage('REQ Level Hierarchy', violations.join('<br>'));
            return;
        }

    }

    baseSaveChanges();

};

// Advanced fields (insertAdvancedFields, apps/editor.js) only mark the row as changed via a
// 'keyup' listener - fine for text/number fields, but Single/Multiple Selection, Checkbox and
// Radio Button controls are driven by mouse clicks (selectPicklistValue etc. in
// contents/item.js), which never fire 'keyup'. Without the row-level .changed class,
// editExistingItems() (apps/editor.js) skips the item entirely on save - the individual field
// itself does get marked .field-editable.changed, but it's never picked up. This mirrors the
// exact click targets contents/item.js already uses to mark the field itself changed.
// A plain jQuery delegated listener on 'click' (bubble phase) does not work here: the
// picklist-option handler in contents/item.js calls e.stopPropagation() before doing its work,
// so the click never bubbles up to document. Using the DOM capture phase (the `true` third
// argument) runs this listener on the way down, before that stopPropagation() takes effect.
document.addEventListener('click', function(e) {

    const elemTarget = $(e.target).closest(
        '.editor-item-advanced .picklist-option, ' +
        '.editor-item-advanced .checkbox, ' +
        '.editor-item-advanced .radio-option, ' +
        '.editor-item-advanced .picklist-selected-item-remove, ' +
        '.editor-item-advanced .picklist-actions .icon-cancel'
    );

    if(elemTarget.length > 0) setChanged(elemTarget.closest('.editor-item'));

}, true);

// Requirements Dashboard: KPI tiles and charts for the currently open structure. Users found
// large specifications hard to oversee in the Content Editor alone. The dashboard takes the
// place of the Content Editor and its side panels while active, but the Navigator stays visible
// so tiles and bars can filter it. Toggle and panel are inserted via DOM here, not in
// editor.pug, to keep future Autodesk updates of the core files mergeable.
$(document).ready(function() {

    $('<div></div>')
        .attr('id', 'button-toggle-dashboard')
        .addClass('button')
        .addClass('with-toggle')
        .addClass('toggle-off')
        .attr('title', 'Click to toggle the dashboard of this structure on/off')
        .html('Dashboard')
        .insertBefore('#button-sync')
        .click(function() {
            toggleDashboard();
        });

    const elemDashboard = $('<div></div>')
        .attr('id', 'dashboard')
        .addClass('surface-level-1')
        .addClass('pos-abs-right')
        .appendTo('#main');

    const elemHeader = $('<div></div>').appendTo(elemDashboard)
        .addClass('panel-header');

    $('<div></div>').appendTo(elemHeader)
        .addClass('panel-title')
        .append($('<div></div>').addClass('panel-title-main').html('Dashboard'));

    const elemControls = $('<div></div>').appendTo(elemHeader)
        .attr('id', 'dashboard-controls')
        .addClass('panel-controls');

    // Upper levels of a structure are mostly chapters for grouping, the actual requirements sit
    // at the bottom (see process description, 5.3) - counting chapters would distort ratios
    // such as the validation coverage, so they can be left out.
    $('<div></div>').appendTo(elemControls)
        .attr('id', 'dashboard-only-leaves')
        .addClass('button')
        .addClass('with-toggle')
        .addClass('toggle-off')
        .attr('title', 'Count only requirements without sub requirements (leaves), not the chapters above them')
        .html('Only Leaves')
        .click(function() {
            $(this).toggleClass('toggle-on').toggleClass('toggle-off');
            clearDashboardFilter();
            renderDashboard();
        });

    $('<div></div>').appendTo(elemControls)
        .attr('id', 'dashboard-refresh')
        .addClass('button')
        .addClass('with-icon')
        .addClass('icon-refresh')
        .attr('title', 'Reload the saved state from Fusion Manage')
        .html('Refresh')
        .click(function() {
            loadDashboardData();
        });

    $('<div></div>').appendTo(elemDashboard)
        .attr('id', 'dashboard-content')
        .addClass('panel-content')
        .addClass('surface-level-1')
        .addClass('no-scrollbar');

});

function toggleDashboard() {

    $('body').toggleClass('dashboard-mode');
    $('#button-toggle-dashboard').toggleClass('toggle-on').toggleClass('toggle-off');

    if($('body').hasClass('dashboard-mode')) showDashboard();

}

// The dashboard always shows the saved state as returned by Fusion Manage, loaded through its
// own BOM view (config.dashboard.bomViewName) rather than reusing bomPartsList: the editor
// never refreshes bomPartsList after saving, and its own view lacks fields such as Change
// Pending. Unsaved edits are therefore excluded by design and only reported as a count.
let dashboardData = { link : '', parts : [], stale : true, loading : false, timestamp : null, approvalStates : {} };
let dashboardChecksOpen = false; // Process Checks folded away until clicked, kept while the dashboard re-renders

function showDashboard() {

    if(dashboardData.stale || (dashboardData.link !== links.root)) loadDashboardData();
    else renderDashboard();

}
function loadDashboardData() {

    if(isBlank(config.dashboard)) return;
    if(dashboardData.loading) return;

    // Template, draft and empty modes have no saved structure of their own yet (in template
    // mode links.root even points at the template), so there is nothing meaningful to show.
    if((editMode !== 'existing') || isBlank(links.root)) {
        showDashboardMessage('The dashboard is available once this structure has been saved.');
        return;
    }

    const link = links.root;

    dashboardData.loading = true;
    clearDashboardFilter();
    showDashboardMessage('Loading saved state ...');

    $.get('/plm/bom-views-and-fields', { link : link }, function(response) {

        const bomViews = (response.error || !Array.isArray(response.data)) ? [] : response.data;
        const bomView  = bomViews.find(function(view) { return view.name === config.dashboard.bomViewName; });

        if(isBlank(bomView)) {
            dashboardData.loading = false;
            showDashboardMessage('BOM view "' + config.dashboard.bomViewName + '" could not be found.' + (response.error ? ' ' + response.message : ''));
            return;
        }

        // Same depth and revision bias as the Navigator, so both show the same revisions
        $.get('/plm/bom', {
            link            : link,
            depth           : settings.tree.depth,
            revisionBias    : settings.tree.revisionBias,
            viewId          : bomView.id,
            getBOMPartsList : true
        }, function(response) {

            dashboardData.loading = false;

            if(link !== links.root) return;

            if(response.error) {
                showDashboardMessage(response.message);
                return;
            }

            dashboardData.link      = link;
            dashboardData.parts     = response.data.bomPartsList.slice(1); // Index 0 is the root itself
            dashboardData.stale     = false;
            dashboardData.timestamp = new Date();

            loadDashboardApprovalStates(renderDashboard);

        });

    });

}
// "Change Pending" (WORKING_CHANGE_ORDER) names the open Requirement Approval of a row, but not
// its workflow state - which is what tells preparation (Definition) from review apart. The
// details of each distinct approval are fetched once (a structure usually has only a few).
// getBOMPartsList (routes/plm.js) keeps the raw field value in part.fields, which carries the
// link, while part.details only holds its title. Rows whose value has no link, or whose
// approval could not be read, end up with an unknown state rather than a guessed one.
function getDashboardChangeLink(part) {

    const field = part.fields.find(function(field) { return field.fieldId === config.dashboard.fieldIds.change; });
    const value = isBlank(field) ? null : field.value;

    return (!isBlank(value) && (typeof value === 'object') && !isBlank(value.link)) ? value.link : '';

}
function loadDashboardApprovalStates(callback) {

    dashboardData.approvalStates = {};

    if(!hasDashboardField(config.dashboard.fieldIds.change)) { callback(); return; }

    const links = [...new Set(dashboardData.parts.map(getDashboardChangeLink).filter(function(link) { return !isBlank(link); }))];

    if(links.length === 0) { callback(); return; }

    showDashboardMessage('Loading ' + links.length + ' Requirement Approval(s) ...');

    Promise.all(links.map(function(link) { return $.get('/plm/details', { link : link }); })).then(function(responses) {

        responses.forEach(function(response, index) {
            if(!response.error && !isBlank(response.data.currentState)) dashboardData.approvalStates[links[index]] = response.data.currentState.title;
        });

        callback();

    });

}
function getDashboardApprovalState(part) {

    if(isBlank(part.details[config.dashboard.fieldIds.change])) return null;    // No change pending

    return dashboardData.approvalStates[getDashboardChangeLink(part)] || '';    // '' = state unknown

}
function showDashboardMessage(message) {

    $('#dashboard-content').html('').append(
        $('<div></div>').addClass('dashboard-message').html(message)
    );

}
// The rows all counts and charts are based on: either every row, or only the leaves (see the
// Only Leaves toggle). The Navigator filter uses the same rows, so tile and filter always agree.
function getDashboardParts() {

    if($('#dashboard-only-leaves').hasClass('toggle-off')) return dashboardData.parts;

    return dashboardData.parts.filter(function(part) { return !part.hasChildren; });

}
function hasDashboardField(fieldId) {

    return !isBlank(fieldId) && (dashboardData.parts.length > 0) && dashboardData.parts[0].details.hasOwnProperty(fieldId);

}
function insertDashboardSection(elemParent, title) {

    $('<div></div>').appendTo(elemParent)
        .addClass('dashboard-section-title')
        .html(title);

    return $('<div></div>').appendTo(elemParent)
        .addClass('dashboard-tiles');

}
// Row predicates shared by key indicators, tiles and charts, so all of them agree on what
// "done", "open" or "validated" means. "Validated" means a closed validation wrote a conclusive
// result (passed or failed); "Pending" is written when a validation was closed without one and
// does not count - otherwise the coverage would look better than it is.
function getDashboardPredicates() {

    const fieldIds = config.dashboard.fieldIds;
    const passed   = config.dashboard.validationPassed || [];
    const failed   = config.dashboard.validationFailed;

    const predicates = {
        isDone      : function(part) { return part.details[fieldIds.lifecycle] === config.dashboard.lifecycleDone; },
        isArchived  : function(part) { return part.details[fieldIds.lifecycle] === config.dashboard.lifecycleArchived; },
        isPassed    : function(part) { return passed.includes(part.details[fieldIds.validation]); },
        isFailed    : function(part) { return part.details[fieldIds.validation] === failed; },
        hasChange   : function(part) { return !isBlank(part.details[fieldIds.change]); },
        hasTestDefinition : function(part) {
            const testFieldIds = config.dashboard.testDefinitionFieldIds || [];
            return (testFieldIds.length > 0) && testFieldIds.every(function(fieldId) { return !isBlank(part.details[fieldId]); });
        }
    };

    predicates.isOpen      = function(part) { return !predicates.isDone(part) && !predicates.isArchived(part); };
    predicates.isValidated = function(part) { return predicates.isPassed(part) || predicates.isFailed(part); };

    return predicates;

}

// Traffic light of a key indicator. ratio is 0 to 1, null when nothing can be counted (n/a);
// limits are given in percent, see config.dashboard.thresholds. Compared unrounded, so 99.6 %
// is not shown as green for a limit of 100 %.
function getDashboardTrafficLight(ratio, limits) {

    if(ratio === null) return 'na';
    if(isBlank(limits)) return 'neutral';

    const percent = ratio * 100;

    if(limits.lowerIsBetter) return (percent <= limits.green) ? 'green' : ((percent <= limits.yellow) ? 'yellow' : 'red');

    return (percent >= limits.green) ? 'green' : ((percent >= limits.yellow) ? 'yellow' : 'red');

}
// Whole percent, but never 100 % unless it is exactly that and never 0 % while something is
// counted, so the figure and the traffic light cannot contradict each other.
function formatDashboardPercent(ratio) {

    if(ratio === null) return '-';

    const percent = ratio * 100;

    if(percent >= 100) return '100 %';
    if((percent > 0) && (percent < 1)) return '< 1 %';

    return Math.min(99, Math.round(percent)) + ' %';

}

// The key indicators at the head of the dashboard. Each is a ratio of rows with the rows that
// need attention as its drill-down filter. An indicator whose fields are not part of the BOM
// view is 'na' (the missing fields are listed at the top of the dashboard anyway) rather than
// counted wrongly.
function getDashboardKpis(parts) {

    const fieldIds   = config.dashboard.fieldIds;
    const limits     = config.dashboard.thresholds || {};
    const test       = getDashboardPredicates();
    const hasFields  = function(list) { return list.every(hasDashboardField); };
    const testFields = config.dashboard.testDefinitionFieldIds || [];
    const completeBy = (config.dashboard.completenessFields || []).map(function(field) {
        return { label : field.label, fieldId : fieldIds[field.key] };
    });

    const build = function(id, label, numerator, denominator, subtitle, filter, filterLabel, limitKey) {
        const ratio = (denominator > 0) ? (numerator / denominator) : null;
        return {
            id          : id,
            label       : label,
            numerator   : numerator,
            denominator : denominator,
            ratio       : ratio,
            status      : getDashboardTrafficLight(ratio, limits[limitKey]),
            subtitle    : subtitle,
            filter      : filter,
            filterLabel : filterLabel
        };
    };
    const unavailable = function(id, label, subtitle) {
        return { id : id, label : label, numerator : 0, denominator : 0, ratio : null, status : 'na', subtitle : subtitle, filter : null, filterLabel : '' };
    };

    let kpis = [];

    // Maturity: progress, not a quality - no traffic light. Archived rows are not part of the work to be done.
    if(hasFields([ fieldIds.lifecycle ])) {
        const done = parts.filter(test.isDone).length;
        const open = parts.filter(test.isOpen).length;
        const archived = parts.filter(test.isArchived).length;
        kpis.push(build('maturity', 'Maturity', done, done + open, done + ' released, ' + open + ' open' + ((archived > 0) ? (', ' + archived + ' archived not counted') : ''), test.isOpen, 'Open', 'maturity'));
    } else kpis.push(unavailable('maturity', 'Maturity', 'Lifecycle missing in BOM view'));

    if(hasFields([ fieldIds.lifecycle, fieldIds.validation ])) {
        const released  = parts.filter(test.isDone);
        const validated = released.filter(test.isValidated).length;
        kpis.push(build('validationCoverage', 'Validation Coverage', validated, released.length, validated + ' of ' + released.length + ' released validated',
            function(part) { return test.isDone(part) && !test.isValidated(part); }, 'Released, Not Validated', 'validationCoverage'));
    } else kpis.push(unavailable('validationCoverage', 'Validation Coverage', 'Validation result missing in BOM view'));

    if(hasFields([ fieldIds.validation ])) {
        const conclusive = parts.filter(test.isValidated).length;
        const passed     = parts.filter(test.isPassed).length;
        kpis.push(build('successRate', 'Success Rate', passed, conclusive, passed + ' of ' + conclusive + ' validated successfully',
            test.isFailed, 'Not Fulfilled', 'successRate'));
    } else kpis.push(unavailable('successRate', 'Success Rate', 'Validation result missing in BOM view'));

    if((testFields.length > 0) && hasFields(testFields)) {
        const defined = parts.filter(test.hasTestDefinition).length;
        kpis.push(build('testability', 'Testability', defined, parts.length, defined + ' of ' + parts.length + ' with complete test definition',
            function(part) { return !test.hasTestDefinition(part); }, 'Test Definition Incomplete', 'testability'));
    } else kpis.push(unavailable('testability', 'Testability', 'Test definition fields missing in BOM view'));

    if((completeBy.length > 0) && hasFields(completeBy.map(function(field) { return field.fieldId; }))) {

        const isComplete = function(part) { return completeBy.every(function(field) { return !isBlank(part.details[field.fieldId]); }); };
        const complete   = parts.filter(isComplete).length;

        // Which field is empty most often - tells where to start
        const gaps    = completeBy.map(function(field) {
            return { label : field.label, count : parts.filter(function(part) { return isBlank(part.details[field.fieldId]); }).length };
        }).sort(function(a, b) { return b.count - a.count; });
        const subtitle = (complete === parts.length) ? 'All fields filled in' : (complete + ' of ' + parts.length + ' complete, most often missing: ' + gaps[0].label + ' (' + gaps[0].count + ')');

        kpis.push(build('masterData', 'Master Data', complete, parts.length, subtitle,
            function(part) { return !isComplete(part); }, 'Master Data Incomplete', 'masterData'));

    } else kpis.push(unavailable('masterData', 'Master Data', 'Fields missing in BOM view'));

    if(hasFields([ fieldIds.change ])) {
        const pending = parts.filter(test.hasChange).length;
        kpis.push(build('changePressure', 'Change Pressure', pending, parts.length, pending + ' of ' + parts.length + ' with pending change',
            test.hasChange, 'Change Pending', 'changePressure'));
    } else kpis.push(unavailable('changePressure', 'Change Pressure', 'Change field missing in BOM view'));

    return kpis;

}

function renderDashboard() {

    if(isBlank(dashboardData.timestamp)) return;

    const elemContent  = $('#dashboard-content').html('');
    const countUnsaved = getDashboardUnsavedCount();
    const onlyLeaves   = $('#dashboard-only-leaves').hasClass('toggle-on');

    $('<div></div>').appendTo(elemContent)
        .addClass('dashboard-status')
        .html('Saved state of ' + dashboardData.timestamp.toLocaleTimeString() + ', ' + dashboardData.parts.length + ' requirement rows, ' +
            new Set(dashboardData.parts.map(function(part) { return part.link; })).size + ' unique (reused ones only once)' +
            (onlyLeaves ? ', counting only the ' + getDashboardParts().length + ' leaves' : ''));

    if(countUnsaved > 0) {
        $('<div></div>').appendTo(elemContent)
            .addClass('dashboard-unsaved')
            .html(countUnsaved + ' unsaved change(s) in the Content Editor are not included. Save them to update the dashboard.');
    }

    // getBOMPartsList (routes/plm.js) sets every field of the view to null when empty, so a
    // key missing entirely means the field is not part of the BOM view - a configuration
    // error that would otherwise silently show up as zero counts.
    const fieldIds      = config.dashboard.fieldIds;
    const testFieldIds  = config.dashboard.testDefinitionFieldIds || [];
    const assessmentIds = (config.dashboard.assessmentFields || []).map(function(assessment) { return assessment.fieldId; });
    const missingFields = (dashboardData.parts.length === 0) ? [] : Object.values(fieldIds).concat(testFieldIds, assessmentIds).filter(function(fieldId) {
        return !hasDashboardField(fieldId);
    });

    if(missingFields.length > 0) {
        $('<div></div>').appendTo(elemContent)
            .addClass('dashboard-unsaved')
            .html('Missing in BOM view "' + config.dashboard.bomViewName + '": ' + missingFields.join(', '));
    }

    // Counted per row, the same way the Navigator lists them (a reused requirement appears
    // once per usage), so a Navigator filter by tile later shows exactly the number on it.
    const parts = getDashboardParts();
    const test  = getDashboardPredicates();

    // Key indicators first: ratios with traffic light, for a quick read of where the structure stands.
    // "Not Fulfilled" is the one absolute number next to them, as each of these rows needs a decision.
    const elemKpis = insertDashboardSection(elemContent, 'Key Indicators');

    for(let kpi of getDashboardKpis(parts)) insertDashboardKpiTile(elemKpis, kpi);

    if(hasDashboardField(fieldIds.validation)) {
        const countFailed = parts.filter(test.isFailed).length;
        insertDashboardTile(elemKpis, 'Not Fulfilled', countFailed, 'Latest result ' + config.dashboard.validationFailed + ', decision needed',
            (countFailed > 0) ? 'dashboard-kpi dashboard-kpi-red' : '', test.isFailed);
    }

    const elemCharts = $('<div></div>').appendTo(elemContent)
        .addClass('dashboard-charts');

    // Where the requirements stand on the way to released and validated: one bar, in the order of the process
    const pipelineGroups = getDashboardPipelineGroups(parts);

    insertDashboardBarChart(elemCharts, 'dashboard-chart-pipeline', 'Release Pipeline', 'Stage', '',
        pipelineGroups, pipelineGroups.map(function(group) { return group.color; }));

    // The same four steps (see getDashboardProgressSeries) in every stacked chart, so the colors always mean the same.
    // Known levels first, in hierarchy order (same ranking as the save-time check)
    insertDashboardStackedChart(elemCharts, 'dashboard-chart-level', 'Progress by REQ Level', 'REQ Level', parts,
        getDashboardFieldCategories(parts, fieldIds.level, Object.keys(config.wsMain.reqLevelRank || {}), '(no REQ Level)'));

    if(hasDashboardField(fieldIds.chapter)) {
        insertDashboardStackedChart(elemCharts, 'dashboard-chart-chapter', 'Progress by Chapter', 'Chapter', parts,
            getDashboardChapterCategories(parts, config.dashboard.chapterChartLimit || 12));
    }

    if(hasDashboardField(fieldIds.priority)) {
        insertDashboardStackedChart(elemCharts, 'dashboard-chart-priority', 'Progress by Priority', 'Priority', parts,
            getDashboardFieldCategories(parts, fieldIds.priority, config.dashboard.priorityOrder || [], '(no priority)'));
    }

    // Who owns the open work - only for fields in the BOM view that actually hold values
    for(let owner of (config.dashboard.ownerFields || [])) {
        const ownerFieldId = fieldIds[owner.key];
        if(hasDashboardField(ownerFieldId) && parts.some(function(part) { return !isBlank(part.details[ownerFieldId]); })) {
            insertDashboardStackedChart(elemCharts, 'dashboard-chart-owner-' + owner.key, 'Progress by ' + owner.label, owner.label, parts,
                getDashboardFieldCategories(parts, ownerFieldId, [], '(not assigned)'));
        }
    }

    // LATEST_VALIDATION_RESULT is only written when a validation process gets closed (see
    // config.dashboard), so validations still running are not reflected - said in the title.
    const validationGroups = getDashboardGroups(parts, fieldIds.validation, config.dashboard.validationResults || [], '(not validated)');

    insertDashboardBarChart(elemCharts, 'dashboard-chart-validation', 'Latest Validation Result (closed validations only)', 'Validation', fieldIds.validation,
        validationGroups, validationGroups.map(function(group) { return getValidationColor(group.value); }));

    if(hasDashboardField(fieldIds.validationDate)) {
        const ageGroups = getDashboardAgeGroups(parts, fieldIds.validationDate);
        insertDashboardBarChart(elemCharts, 'dashboard-chart-validation-age', 'Age of Latest Validation', 'Validation age', '',
            ageGroups, ageGroups.map(function(group) { return group.color; }));
    }

    // Assessment picklists (Priority, Risk, Difficulty) - one chart per field configured and
    // present in the BOM view, nothing shown as long as none is configured
    for(let assessment of (config.dashboard.assessmentFields || [])) {
        if(hasDashboardField(assessment.fieldId)) {
            insertDashboardBarChart(elemCharts, 'dashboard-chart-assessment-' + assessment.fieldId, 'Requirements by ' + assessment.label, assessment.label, assessment.fieldId,
                getDashboardGroups(parts, assessment.fieldId, assessment.order || []));
        }
    }


    // Process checks: rules from the process description that are not indicators of progress but
    // point at rows worth a look. Folded away by default, the title says how many findings there are.
    const parentOf = getDashboardParents();
    const checks   = [];

    // Validation before release is the wrong way round (5.6)
    checks.push({ label : 'Validated, Not Released', subtitle : 'Should be released before validation', filter : function(part) {
        return test.isValidated(part) && test.isOpen(part);
    }});

    // Catalog requirements are meant to be reused only once released (5.5)
    checks.push({ label : 'Catalog, Not Released', subtitle : 'Reused before its release', filter : function(part) {
        return (part.details[fieldIds.category] === config.dashboard.categoryCatalog) && test.isOpen(part);
    }});

    // Releasing a requirement releases all its sub requirements (5.6), so an unreleased row
    // below a released one points to a later change or an inconsistency worth checking.
    checks.push({ label : 'Unreleased Below Released', subtitle : 'Parent released, this row not', filter : function(part) {
        const parent = parentOf.get(part);
        return !isBlank(parent) && test.isDone(parent) && test.isOpen(part);
    }});

    if(hasDashboardField(fieldIds.change)) {
        checks.push({ label : 'Change Pending, State Unknown', subtitle : 'Approval state could not be read', filter : function(part) {
            return getDashboardApprovalState(part) === '';
        }});
    }

    if(hasDashboardField(fieldIds.conflicts)) {
        checks.push({ label : 'With Conflicts', subtitle : 'Conflicting requirements entered', filter : function(part) {
            return !isBlank(part.details[fieldIds.conflicts]);
        }});
    }

    // Not a finding, only how far the risk analysis reaches
    if(hasDashboardField(fieldIds.fmea)) {
        checks.push({ label : 'With FMEA Link', subtitle : 'Linked to a failure mode analysis', info : true, filter : function(part) {
            return !isBlank(part.details[fieldIds.fmea]);
        }});
    }

    const countFindings = checks.filter(function(check) { return !check.info; }).reduce(function(sum, check) { return sum + parts.filter(check.filter).length; }, 0);

    const elemChecksTitle = $('<div></div>').appendTo(elemContent)
        .addClass('dashboard-section-title')
        .addClass('dashboard-section-collapsible')
        .toggleClass('open', dashboardChecksOpen)
        .attr('title', 'Click to show or hide')
        .html('Process Checks (' + countFindings + ((countFindings === 1) ? ' finding' : ' findings') + ')');

    const elemChecks = $('<div></div>').appendTo(elemContent)
        .addClass('dashboard-tiles')
        .toggle(dashboardChecksOpen);

    elemChecksTitle.click(function() {
        dashboardChecksOpen = !dashboardChecksOpen;
        $(this).toggleClass('open', dashboardChecksOpen);
        elemChecks.toggle(dashboardChecksOpen);
    });

    for(let check of checks) {
        insertDashboardFilterTile(elemChecks, parts, check.label, check.subtitle, check.info ? '' : 'dashboard-tile-warning', check.filter);
    }

}

// Stage of the release process of each row, one stage per row (archived ones are not part of it).
// In revision means a released row with a pending change, it counts as released here.
function getDashboardPipelineGroups(parts) {

    const test   = getDashboardPredicates();
    const states = config.dashboard.approvalStates;
    const style  = getComputedStyle(document.body);
    const color  = function(name, fallback) { return style.getPropertyValue(name).trim() || fallback; };

    const stageOf = function(part) {
        if(test.isArchived(part)) return '';
        if(test.isDone(part)) return 'released';
        const state = getDashboardApprovalState(part);
        if(states.review.includes(state))      return 'review';
        if(states.preparation.includes(state)) return 'preparation';
        return 'open';
    };

    return [
        { key : 'open',        label : 'Open (no approval yet)', color : color('--color-gray-500', '#999') },
        { key : 'preparation', label : 'In Preparation',        color : color('--color-blue-500', '#2a6') },
        { key : 'review',      label : 'In Review',             color : color('--color-status-yellow', '#ec0') },
        { key : 'released',    label : 'Released',              color : color('--color-status-green', '#2a2') }
    ].map(function(stage) {
        const filter = function(part) { return stageOf(part) === stage.key; };
        return { label : stage.label, color : stage.color, filter : filter, count : parts.filter(filter).length };
    });

}

// Work state of a row in four exclusive steps, which every stacked chart uses:
//   open       not released yet
//   released   released, but without a conclusive validation result
//   validated  released and validated successfully
//   failed     latest validation failed ("Not Fulfilled")
// Archived rows have none ('') and are left out of these charts.
function getDashboardProgressState(part) {

    const test = getDashboardPredicates();

    if(test.isArchived(part)) return '';
    if(test.isFailed(part))   return 'failed';
    if(!test.isDone(part))    return 'open';

    return test.isPassed(part) ? 'validated' : 'released';

}
function getDashboardProgressSeries() {

    const style = getComputedStyle(document.body);
    const color = function(name, fallback) { return style.getPropertyValue(name).trim() || fallback; };

    return [
        { key : 'open',      label : 'Open',                  color : color('--color-blue-500', '#27c')     },
        { key : 'released',  label : 'Released, Not Validated', color : color('--color-status-yellow', '#ec0') },
        { key : 'validated', label : 'Validated',             color : color('--color-status-green', '#2a2')  },
        { key : 'failed',    label : 'Not Fulfilled',         color : color('--color-status-red', '#d33')    }
    ];

}
// Categories of a stacked chart from the values of one field (see getDashboardGroups): given
// values first, then any other value, then empty ones.
function getDashboardFieldCategories(parts, fieldId, order, emptyLabel) {

    return getDashboardGroups(parts, fieldId, order, emptyLabel).map(function(group) {
        return {
            label : group.label,
            match : function(part) { return (group.value === '') ? isBlank(part.details[fieldId]) : (part.details[fieldId] === group.value); }
        };
    });

}
// One category per chapter, those with the most work still to do first. Large specifications
// have many chapters, so only the first limit are shown and the rest is summed up - the chart
// stays readable and the remaining work is not lost.
function getDashboardChapterCategories(parts, limit) {

    const fieldId    = config.dashboard.fieldIds.chapter;
    const categories = getDashboardFieldCategories(parts, fieldId, [], '(no chapter)');

    const remaining = function(category) {
        return parts.filter(function(part) {
            const state = getDashboardProgressState(part);
            return category.match(part) && (state !== '') && (state !== 'validated');
        }).length;
    };

    categories.forEach(function(category) { category.remaining = remaining(category); });
    categories.sort(function(a, b) { return (b.remaining - a.remaining) || a.label.localeCompare(b.label); });

    if(categories.length <= limit) return categories;

    const shown = categories.slice(0, limit);
    const rest  = categories.slice(limit);

    shown.push({
        label : '(' + rest.length + ' other chapters)',
        match : function(part) { return rest.some(function(category) { return category.match(part); }); }
    });

    return shown;

}
// Stacked horizontal bars: one bar per category, split into the four work states. A click on a
// segment filters the Navigator to exactly those rows. Categories without rows are left out.
function insertDashboardStackedChart(elemParent, id, title, fieldLabel, parts, categories) {

    const series = getDashboardProgressSeries();
    const counts = categories.map(function(category) {
        return series.map(function(entry) {
            return parts.filter(function(part) { return category.match(part) && (getDashboardProgressState(part) === entry.key); }).length;
        });
    });
    const shown  = categories.map(function(category, index) { return index; }).filter(function(index) {
        return counts[index].some(function(count) { return count > 0; });
    });

    if(shown.length === 0) return;

    const elemCanvas = insertDashboardChartBox(elemParent, id, title, 90 + (shown.length * 32));

    loadChartLibrary(function() {

        if(!isBlank(dashboardCharts[id])) dashboardCharts[id].destroy();

        const style     = getComputedStyle(document.body);
        const colorFont = style.getPropertyValue('--color-font').trim();
        const colorGrid = style.getPropertyValue('--color-surface-level-4').trim();

        dashboardCharts[id] = new Chart(elemCanvas.get(0), {
            type : 'bar',
            data : {
                labels   : shown.map(function(index) { return categories[index].label; }),
                datasets : series.map(function(entry, indexSeries) {
                    return {
                        label           : entry.label,
                        data            : shown.map(function(index) { return counts[index][indexSeries]; }),
                        backgroundColor : entry.color
                    };
                })
            },
            options : {
                indexAxis           : 'y',
                maintainAspectRatio : false,
                animation           : false,
                plugins             : { legend : { position : 'bottom', labels : { color : colorFont } } },
                onHover             : function(e, elements) {
                    e.native.target.style.cursor = (elements.length > 0) ? 'pointer' : 'default';
                },
                onClick             : function(e, elements) {
                    if(elements.length === 0) return;
                    const category = categories[shown[elements[0].index]];
                    const entry    = series[elements[0].datasetIndex];
                    applyDashboardFilter(fieldLabel + ': ' + category.label + ' - ' + entry.label, function(part) {
                        return category.match(part) && (getDashboardProgressState(part) === entry.key);
                    });
                },
                scales              : {
                    x : { stacked : true, beginAtZero : true, ticks : { precision : 0, color : colorFont }, grid : { color : colorGrid } },
                    y : { stacked : true, ticks : { color : colorFont }, grid : { display : false } }
                }
            }
        });

    });

}

// Groups rows by the age of a date field, in days. Each group carries its own filter, as
// age ranges cannot be matched by value equality like the other charts. The limits come from
// config.dashboard.validationAgeDays (default 30 and 90): up to the first limit is fine,
// beyond the last one is outdated.
function getDashboardAgeGroups(parts, fieldId) {

    const now    = new Date();
    const limits = (config.dashboard.validationAgeDays || [ 30, 90 ]).slice().sort(function(a, b) { return a - b; });
    const style  = getComputedStyle(document.body);
    const color  = function(name, fallback) { return style.getPropertyValue(name).trim() || fallback; };
    const colors = [ color('--color-status-green', '#2a2'), color('--color-status-yellow', '#ec0'), color('--color-status-red', '#d33') ];

    let ranges = [];

    limits.forEach(function(limit, index) {
        const min = (index === 0) ? 0 : (limits[index - 1] + 1);
        ranges.push({ label : (index === 0) ? ('Up to ' + limit + ' days') : (min + ' to ' + limit + ' days'), min : min, max : limit });
    });

    ranges.push({ label : 'Over ' + limits[limits.length - 1] + ' days', min : limits[limits.length - 1] + 1, max : Infinity });

    // Fresh is green, the last range red, anything between yellow
    ranges.forEach(function(range, index) {
        range.color = (index === 0) ? colors[0] : ((index === ranges.length - 1) ? colors[2] : colors[1]);
    });

    const getAge = function(part) {
        const date = new Date(part.details[fieldId]);
        return (isBlank(part.details[fieldId]) || isNaN(date)) ? null : Math.floor((now - date) / 86400000);
    };

    let groups = ranges.map(function(range) {
        return { label : range.label, color : range.color, filter : function(part) { const age = getAge(part); return (age !== null) && (age >= range.min) && (age <= range.max); } };
    });

    groups.push({ label : '(no date)', color : color('--color-gray-500', '#999'), filter : function(part) { return getAge(part) === null; } });

    groups.forEach(function(group) { group.count = parts.filter(group.filter).length; });

    return groups.filter(function(group) { return group.count > 0; });

}

// Parent row of each row, from the tree order and levels (the root itself is not included)
function getDashboardParents() {

    let result  = new Map();
    let parents = [];

    for(let part of dashboardData.parts) {
        parents[part.level] = part;
        parents.length      = part.level + 1;
        if(part.level > 1) result.set(part, parents[part.level - 1]);
    }

    return result;

}

// Colors for the result values written by "REQ - Requirement Validations WF Actions.js";
// any other value gets the neutral bar color.
function getValidationColor(value) {

    const style = getComputedStyle(document.body);
    const names = { 'Success' : '--color-status-green', 'Conditional Success' : '--color-status-yellow', 'Failed' : '--color-status-red', '' : '--color-gray-500' };

    return style.getPropertyValue(names[value] || '--color-blue-500').trim();

}

// Groups the rows by the value of one field: given values first in the given order, then any
// other value found (sorted), then empty ones - so values not yet known to the configuration
// still show up instead of being dropped.
function getDashboardGroups(parts, fieldId, order, emptyLabel) {

    let counts = {};
    let empty  = 0;

    for(let part of parts) {
        const value = part.details[fieldId];
        if(isBlank(value)) empty++;
        else counts[value] = (counts[value] || 0) + 1;
    }

    const others = Object.keys(counts).filter(function(value) { return !order.includes(value); }).sort();
    const groups = order.concat(others).filter(function(value) { return counts.hasOwnProperty(value); }).map(function(value) {
        return { label : value, value : value, count : counts[value] };
    });

    if(empty > 0) groups.push({ label : emptyLabel || '(empty)', value : '', count : empty });

    return groups;

}

// Chart.js is only needed while the dashboard is in use, so the library (the UMD build, see
// libs/chart.umd.js) is loaded on first use rather than on every editor start, and without
// touching editor.pug.
let dashboardCharts = {};

function loadChartLibrary(callback) {

    if(typeof Chart !== 'undefined') { callback(); return; }

    // The UMD build only sets the global Chart if no AMD loader (define.amd) is present on the
    // page, otherwise it registers there instead - report that rather than failing silently.
    $.ajax({ url : '/javascripts/libs/chart.umd.js', dataType : 'script', cache : true })
        .done(function() {
            if(typeof Chart === 'undefined') showErrorMessage('Dashboard', 'Chart library loaded, but Chart is not available globally.');
            else callback();
        })
        .fail(function() { showErrorMessage('Dashboard', 'Chart library could not be loaded.'); });

}
function insertDashboardChartBox(elemParent, id, title, height) {

    const elemChart = $('<div></div>').appendTo(elemParent)
        .addClass('dashboard-chart')
        .addClass('surface-level-2');

    $('<div></div>').appendTo(elemChart)
        .addClass('dashboard-chart-title')
        .html(title);

    const elemCanvas = $('<canvas></canvas>').attr('id', id);

    $('<div></div>').appendTo(elemChart)
        .addClass('dashboard-chart-canvas')
        .css('height', height + 'px')
        .append(elemCanvas);

    return elemCanvas;

}
function insertDashboardBarChart(elemParent, id, title, fieldLabel, fieldId, groups, colors) {

    const elemCanvas = insertDashboardChartBox(elemParent, id, title, 40 + (groups.length * 36));

    loadChartLibrary(function() {

        if(!isBlank(dashboardCharts[id])) dashboardCharts[id].destroy();

        // Colors are read from the theme variables, so the chart follows light and dark theme
        const style     = getComputedStyle(document.body);
        const colorFont = style.getPropertyValue('--color-font').trim();
        const colorBar  = style.getPropertyValue('--color-blue-500').trim();
        const colorGrid = style.getPropertyValue('--color-surface-level-4').trim();

        dashboardCharts[id] = new Chart(elemCanvas.get(0), {
            type : 'bar',
            data : {
                labels   : groups.map(function(group) { return group.label; }),
                datasets : [{ data : groups.map(function(group) { return group.count; }), backgroundColor : colors || colorBar }]
            },
            options : {
                indexAxis           : 'y',
                maintainAspectRatio : false,
                animation           : false,
                plugins             : { legend : { display : false } },
                onHover             : function(e, elements) {
                    e.native.target.style.cursor = (elements.length > 0) ? 'pointer' : 'default';
                },
                onClick             : function(e, elements) {
                    if(elements.length === 0) return;
                    const group = groups[elements[0].index];
                    applyDashboardFilter(fieldLabel + ': ' + group.label, group.filter || function(part) {
                        return (group.value === '') ? isBlank(part.details[fieldId]) : (part.details[fieldId] === group.value);
                    });
                },
                scales              : {
                    x : { beginAtZero : true, ticks : { precision : 0, color : colorFont }, grid : { color : colorGrid } },
                    y : { ticks : { color : colorFont }, grid : { display : false } }
                }
            }
        });

    });

}
// Key indicator: ratio in percent with traffic light and a bar. A click shows the rows that
// hold the indicator back (kpi.filter), e.g. the released requirements without a validation.
function insertDashboardKpiTile(elemParent, kpi) {

    const elemTile = insertDashboardTile(elemParent, kpi.label, formatDashboardPercent(kpi.ratio), kpi.subtitle,
        'dashboard-kpi dashboard-kpi-' + kpi.status, kpi.filter, kpi.filterLabel);

    if(kpi.ratio === null) elemTile.attr('title', 'Nothing to count or fields missing in the BOM view');

    $('<div></div>').appendTo(elemTile)
        .addClass('dashboard-kpi-bar')
        .append($('<div></div>').addClass('dashboard-kpi-bar-fill').css('width', ((kpi.ratio === null) ? 0 : Math.round(kpi.ratio * 100)) + '%'));

    return elemTile;

}
// Tile whose value is the number of rows matching the filter. Warning tiles are only
// highlighted when there actually is something to look at.
function insertDashboardFilterTile(elemParent, parts, label, subtitle, className, filter) {

    const count = parts.filter(filter).length;

    if((className === 'dashboard-tile-warning') && (count === 0)) className = '';

    return insertDashboardTile(elemParent, label, count, subtitle, className, filter);

}
function insertDashboardTile(elemParent, label, value, subtitle, className, filter, filterLabel) {

    const elemTile = $('<div></div>').appendTo(elemParent)
        .addClass('dashboard-tile')
        .addClass('surface-level-2')
        .addClass(className || '')
        .attr('title', isBlank(filter) ? 'Click to clear the Navigator filter' : 'Click to show only these rows in the Navigator')
        .click(function() {
            if(isBlank(filter)) clearDashboardFilter();
            else applyDashboardFilter(filterLabel || label, filter);
        });

    $('<div></div>').appendTo(elemTile).addClass('dashboard-tile-value').html(value);
    $('<div></div>').appendTo(elemTile).addClass('dashboard-tile-label').html(label);
    $('<div></div>').appendTo(elemTile).addClass('dashboard-tile-subtitle').html(subtitle);

    return elemTile;

}

// Counts rows whose saved state differs from what the Content Editor shows, using the same
// rules saveChanges() (apps/editor.js) applies to decide what to send - read-only here, so
// nothing gets marked or modified. Rows added and deleted again without saving are ignored.
function getDashboardUnsavedCount() {

    let count = 0;

    $('#editor-content').children('.editor-item').each(function() {

        const elemItem = $(this);
        const link     = elemItem.attr('data-link');

        if(elemItem.hasClass('deleted')) {
            if(!isBlank(link)) count++;
        } else if(isBlank(link)) {
            count++;
        } else if(elemItem.hasClass('changed') || elemItem.hasClass('pending-reuse')) {
            count++;
        } else if(isBlank(elemItem.attr('data-edgeid')) || isBlank(elemItem.attr('data-parent'))) {
            count++;
        } else if(elemItem.attr('data-parent') !== getParentLink(elemItem)) {
            count++;
        } else if(elemItem.attr('data-number') !== elemItem.attr('data-position')) {
            count++;
        }

    });

    return count;

}

// Drill-down: restricts the Navigator to the rows behind a tile or bar, keeping their parent
// rows visible (dimmed) so the position in the structure stays recognizable. Rows are matched
// by edge id, which the Navigator and the dashboard's own BOM request share - unlike the item
// link it stays unique for requirements reused in several places. Rows added in the editor but
// not yet saved have no edge id and are hidden, since they are not part of the saved state.
// The filter deliberately stays active when the dashboard is closed, so the matching rows can
// be worked through in the Content Editor one by one.
function applyDashboardFilter(label, filter) {

    clearDashboardFilter();

    const edgeIds = new Set(getDashboardParts().filter(filter).map(function(part) { return String(part.edgeId); }));

    let parents      = [];
    let countMatches = 0;

    $('#tree-tbody').children('.tree-item').each(function() {

        const elemRow = $(this);
        const level   = Number(elemRow.attr('data-level'));

        parents[level] = elemRow;
        parents.length = level + 1;

        // Rows created in the editor and saved since loading only get their edge id on the
        // Content Editor row (storeNewBOMEdgeId), not on the Navigator row - fall back to it.
        const edgeId = elemRow.attr('data-edgeid') || $('#editor-content').children('.id-' + elemRow.attr('data-id')).attr('data-edgeid');

        if(edgeIds.has(edgeId)) {
            countMatches++;
            elemRow.addClass('dashboard-filter-match');
            for(let index = 1; index < level; index++) {
                if(!isBlank(parents[index])) parents[index].addClass('dashboard-filter-parent');
            }
        }

    });

    $('#tree').addClass('dashboard-filtered');

    const elemFilter = $('<div></div>')
        .attr('id', 'dashboard-filter')
        .addClass('button')
        .addClass('with-icon')
        .addClass('icon-close')
        .attr('title', 'Click to clear the dashboard filter')
        .html(label + ' (' + countMatches + ')')
        .click(function(e) {
            e.stopPropagation();
            clearDashboardFilter();
        });

    if($('#tree-controls').length > 0) elemFilter.prependTo('#tree-controls');
    else elemFilter.appendTo('#tree-header');

}
function clearDashboardFilter() {

    $('#dashboard-filter').remove();
    $('#tree').removeClass('dashboard-filtered');
    $('#tree-tbody').find('.dashboard-filter-match, .dashboard-filter-parent').removeClass('dashboard-filter-match').removeClass('dashboard-filter-parent');

}

// A click on a Navigator row while the dashboard is open means "take me there": close the
// dashboard first so the Content Editor is visible again, then let selectBOMItem
// (apps/editor.js) scroll to the matching row as usual.
const baseSelectBOMItem = selectBOMItem;

selectBOMItem = function(elemClicked) {

    if($('body').hasClass('dashboard-mode')) toggleDashboard();

    baseSelectBOMItem(elemClicked);

};

// updateAfterTemplateProcessing (apps/editor.js) only runs at the very end of a save run (see
// editBOMLinks), which makes it the one reliable "save finished" point to hook into. The
// dashboard is only marked stale here and reloads from Fusion Manage the next time it is
// shown, since the Save button is not reachable while the dashboard is open anyway.
const baseUpdateAfterTemplateProcessing = updateAfterTemplateProcessing;

updateAfterTemplateProcessing = function() {

    baseUpdateAfterTemplateProcessing();

    dashboardData.stale = true;

};

// Chapter View: the loaded structure grouped like the department's Excel - one tab per register
// (derived from the field configured as fieldIdRegister, currently REQ LEVEL), chapter headings
// (CHAPTER field) within, requirements below. Navigator, Content Editor and BOM stay untouched.
// Rows can be moved between chapters by drag & drop (allowMove); the new chapter is written into
// the row's CHAPTER Advanced Field in the Content Editor, so the regular "Save All Changes" stores
// it - no separate write path to Fusion Manage. New requirements (allowCreate) work the same way:
// a new Content Editor row with REQ Level and chapter preset. Toggle and panel are inserted via
// DOM here, not in editor.pug, like the dashboard above.
let chapterViewData      = null;      // Built in the afterBOMCompletion wrap below, null while not available
let chapterViewCapture   = null;      // Content Editor row ids collected while the core loop runs
let chapterViewSelection = new Set(); // uids of rows selected with Ctrl / Shift + click
let chapterViewLastClick = null;      // uid of the last selected row, start of a Shift + click range
let chapterViewDrag      = null;      // { register, uids } while rows are being dragged
let chapterViewCollapsed = new Set(); // register key + '|' + chapter key of collapsed chapters
let chapterViewEditUid   = null;      // uid of the row whose title and description are being edited
let chapterViewSearch    = '';        // text typed into the search field, rows without a match are hidden

function getChapterViewConfig() {

    return (!isBlank(config.chapterView) && config.chapterView.enabled) ? config.chapterView : null;

}

$(document).ready(function() {

    const chapterConfig = getChapterViewConfig();

    if(chapterConfig === null) return;

    // Disabled until a structure has been loaded (not on #landing, #start or in template mode)
    $('<div></div>')
        .attr('id', 'button-toggle-chapter-view')
        .addClass('button')
        .addClass('with-toggle')
        .addClass('toggle-off')
        .addClass('disabled')
        .attr('title', 'Click to toggle the chapter view of the loaded structure on/off')
        .text(chapterConfig.labels.toggle)
        .insertBefore('#header-avatar')
        .click(function() {
            toggleChapterView();
        });

    const elemView = $('<div></div>')
        .attr('id', 'chapter-view')
        .addClass('surface-level-1')
        .addClass('pos-abs-right')
        .appendTo('#main');

    const elemHeader = $('<div></div>').appendTo(elemView)
        .addClass('panel-header');

    $('<div></div>').appendTo(elemHeader)
        .addClass('panel-title')
        .append($('<div></div>').addClass('panel-title-main').text(chapterConfig.labels.toggle));

    // Same save as in the Content Editor, whose button is hidden while this view is open
    const elemControls = $('<div></div>').appendTo(elemHeader)
        .addClass('panel-controls');

    // Outside the re-rendered content, so the field keeps its focus while typing
    const elemSearch = $('<div></div>').appendTo(elemControls)
        .addClass('chapter-view-search');

    $('<input></input>').appendTo(elemSearch)
        .attr('id', 'chapter-view-search')
        .attr('placeholder', chapterConfig.labels.searchPlaceholder)
        .on('input', function() {
            setChapterViewSearch($(this).val());
        })
        .on('keydown', function(e) {
            if(e.key === 'Escape') setChapterViewSearch('');
        });

    $('<span></span>').appendTo(elemSearch)
        .attr('id', 'chapter-view-search-clear')
        .addClass('chapter-view-search-clear')
        .addClass('hidden')
        .attr('title', chapterConfig.labels.searchClear)
        .text('\u00d7')
        .click(function() {
            setChapterViewSearch('');
            $('#chapter-view-search').focus();
        });

    $('<div></div>').appendTo(elemControls)
        .attr('id', 'chapter-view-pending')
        .addClass('chapter-view-pending');

    // Both act on the single selected row; a plain click on a row only selects it
    $('<div></div>').appendTo(elemControls)
        .attr('id', 'chapter-view-edit')
        .addClass('button')
        .addClass('with-icon')
        .addClass('icon-edit')
        .addClass('disabled')
        .text(chapterConfig.labels.edit)
        .click(function() {
            const row = getChapterViewSelectedRow();
            if((row !== null) && isChapterViewRowEditable(row)) openChapterViewEdit(row.uid);
        });

    $('<div></div>').appendTo(elemControls)
        .attr('id', 'chapter-view-open')
        .addClass('button')
        .addClass('with-icon')
        .addClass('icon-open')
        .addClass('disabled')
        .text(chapterConfig.labels.openInEditor)
        .click(function() {
            const row = getChapterViewSelectedRow();
            if((row !== null) && (row.editorId !== '')) jumpFromChapterView(row.editorId);
        });

    // Acts on all selected rows, unlike Edit and Open
    $('<div></div>').appendTo(elemControls)
        .attr('id', 'chapter-view-delete')
        .addClass('button')
        .addClass('with-icon')
        .addClass('icon-delete')
        .addClass('disabled')
        .toggleClass('hidden', !chapterConfig.allowDelete)
        .text(chapterConfig.labels.delete)
        .click(function() {
            deleteChapterViewRows(Array.from(chapterViewSelection));
        });

    $('<div></div>').appendTo(elemControls)
        .attr('id', 'chapter-view-save')
        .addClass('button')
        .addClass('default')
        .addClass('hidden')
        .text(chapterConfig.labels.save)
        .click(function() {
            saveChanges();
        });

    $('<div></div>').appendTo(elemView)
        .attr('id', 'chapter-view-content')
        .addClass('panel-content')
        .addClass('surface-level-1');

});

// The core loop of afterBOMCompletion (apps/editor.js) assigns data-id from the global nextId
// counter, not from the bomPartsList index - nextId keeps counting across inserts, so index and
// row id only match on a first load. Recording the ids of the rows actually created during that
// loop gives a reliable index -> row mapping for the jump into the Content Editor.
const baseChapterInsertContentEditorElement = insertContentEditorElement;

insertContentEditorElement = function(elemPrevious, link, number, revision, parent, edge, level, data) {

    const elemTop = baseChapterInsertContentEditorElement(elemPrevious, link, number, revision, parent, edge, level, data);

    if(chapterViewCapture !== null) chapterViewCapture.push(elemTop.attr('data-id'));

    return elemTop;

};

const baseChapterAfterBOMCompletion = afterBOMCompletion;

afterBOMCompletion = function(id, data) {

    if((id !== 'tree') || (getChapterViewConfig() === null)) {
        baseChapterAfterBOMCompletion(id, data);
        return;
    }

    let editorIds = [];

    chapterViewCapture = [];

    try {
        baseChapterAfterBOMCompletion(id, data);
    } finally {
        editorIds          = chapterViewCapture;
        chapterViewCapture = null;
    }

    // In template mode the tree shows the template, not the structure being created, so there
    // is no loaded state of its own to show (same reasoning as the dashboard).
    if(editMode === 'template') {
        chapterViewData = null;
    } else {
        // Exactly one row per entry after the root is expected; if not, the mapping cannot be
        // trusted and the jump is disabled rather than landing on a wrong row.
        if(editorIds.length !== (bomPartsList.length - 1)) {
            console.warn('Chapter View: ' + editorIds.length + ' editor rows for ' + (bomPartsList.length - 1) + ' BOM entries, jump to editor disabled');
            editorIds = [];
        }
        chapterViewData = buildChapterViewData(editorIds);
        chapterViewSelection.clear();
        chapterViewCollapsed.clear();
        chapterViewEditUid = null;
        chapterViewSearch  = '';
        $('#chapter-view-search').val('');
        $('#chapter-view-search-clear').addClass('hidden');
        renderChapterView();
    }

    $('#button-toggle-chapter-view').toggleClass('disabled', chapterViewData === null);

};

// Picklist values arrive as title string from getBOMPartsList (routes/plm.js), but may also be
// a { link, title } object - both are reduced to the display text.
function getChapterViewValue(details, fieldId) {

    if(isBlank(details) || isBlank(fieldId)) return '';

    const value = details[fieldId];

    if(isBlank(value)) return '';
    if(typeof value === 'object') return isBlank(value.title) ? '' : String(value.title);

    return String(value);

}

// getBOMPartsList sets every field of the view on every row (null if empty), the root included,
// so a key missing on the root means the field is not part of the BOM view at all.
function hasChapterViewField(fieldId) {

    return (bomPartsList.length > 0) && !isBlank(bomPartsList[0].details) && bomPartsList[0].details.hasOwnProperty(fieldId);

}

// Grouping ignores case and surrounding blanks, the first spelling found is displayed
function getChapterViewKey(label) {

    return label.trim().toLowerCase();

}

function buildChapterViewData(editorIds) {

    const chapterConfig = getChapterViewConfig();
    const registers     = chapterConfig.registers.map(function(register) {
        return { key : register.value, label : register.label, reqLevel : register.reqLevel || '', chapters : new Map(), count : 0 };
    });
    const unassigned    = { key : 'unassigned', label : chapterConfig.labels.unassigned, reqLevel : '', chapters : new Map(), count : 0 };
    const rows          = new Map();
    const seen          = new Set();

    // Register values are matched case-insensitively, anything else ends up unassigned
    const registerByValue = new Map(registers.map(function(register) { return [ getChapterViewKey(register.key), register ]; }));

    // Index 0 is the root (the specification itself) and not shown
    for(let index = 1; index < bomPartsList.length; index++) {

        const part = bomPartsList[index];

        // Rows without link are placeholders of a new structure, not part of the loaded state
        if(isBlank(part.link)) continue;

        // A reused requirement appears once per usage in the BOM, but only once here
        if(seen.has(part.link)) continue;
        seen.add(part.link);

        const register     = registerByValue.get(getChapterViewKey(getChapterViewValue(part.details, chapterConfig.fieldIdRegister))) || unassigned;
        const chapterLabel = getChapterViewValue(part.details, chapterConfig.fieldIdChapter).trim();
        const chapterKey   = getChapterViewKey(chapterLabel);

        if(!register.chapters.has(chapterKey)) {
            register.chapters.set(chapterKey, { key : chapterKey, label : chapterLabel, rows : [] });
        }

        // chapterKey and chapterLabel (the value written into CHAPTER) follow moves and renames in
        // this view, registerKey follows a change of REQ Level; the original* keys keep the saved state
        const row = {
            uid                 : String(index),
            link                : part.link,
            details             : part.details,
            id                  : getChapterViewValue(part.details, 'ID'),
            editorId            : editorIds[index - 1] || '',
            registerKey         : register.key,
            chapterKey          : chapterKey,
            chapterLabel        : chapterLabel,
            originalRegisterKey : register.key,
            originalKey         : chapterKey,
            originalLabel       : chapterLabel
        };

        register.chapters.get(chapterKey).rows.push(row);
        rows.set(row.uid, row);

        register.count++;

    }

    if(unassigned.count > 0) registers.push(unassigned);

    return {
        root          : links.root,
        registers     : registers,
        rows          : rows,
        canMove       : isChapterViewMoveEnabled(),
        canCreate     : isChapterViewCreateEnabled(),
        hasReqLevel   : hasChapterViewField(chapterConfig.fieldIdReqLevel),
        // Columns included, as a column missing in the BOM view would otherwise just stay empty
        missingFields : [ chapterConfig.fieldIdChapter, chapterConfig.fieldIdRegister ].concat(chapterConfig.columns.map(function(column) { return column.fieldId; })).filter(function(fieldId, index, fieldIds) {
            return (fieldIds.indexOf(fieldId) === index) && !hasChapterViewField(fieldId);
        })
    };

}

// Moving needs CHAPTER as editable Advanced Field: that is where the Content Editor's save picks
// the new value up (editExistingItems sends every .field-editable.changed of a changed row).
function isChapterViewMoveEnabled() {

    const chapterConfig = getChapterViewConfig();

    if(!chapterConfig.allowMove) return false;
    if(!hasChapterViewField(chapterConfig.fieldIdChapter)) return false;

    return (config.wsMain.advancedFields || []).some(function(field) {
        return (field.fieldId === chapterConfig.fieldIdChapter) && field.editable;
    });

}

// New requirements are appended directly below the root, which the core only allows while the
// root itself is WIP (see insertContentEditorElement); users sort them into the BOM afterwards.
// REQ Level and chapter are preset through their Advanced Fields, so both must be editable there.
function isChapterViewCreateEnabled() {

    const chapterConfig = getChapterViewConfig();
    const fieldIds      = [ chapterConfig.fieldIdChapter, chapterConfig.fieldIdRegister ];

    if(!chapterConfig.allowCreate) return false;
    if(bomPartsList.length === 0) return false;
    if(bomPartsList[0].revision !== 'WIP') return false;

    return fieldIds.every(function(fieldId) {
        return (config.wsMain.advancedFields || []).some(function(field) { return (field.fieldId === fieldId) && field.editable; });
    });

}

// Content Editor rows by link and by row id, built once per render. Every row of the view asks for
// its editor rows several times (movable, editable, deleted, pending), and searching the whole
// editor each time grew with rows * rows: 800 requirements took about 7 s per render, with this
// index about 0.5 s. Only valid while rendering, as nothing changes the editor rows meanwhile;
// null outside a render, where the lookups below search the editor directly.
let chapterViewEditorIndex = null;

function buildChapterViewEditorIndex() {

    const index = { byLink : new Map(), byId : new Map() };

    $('#editor-content').children('.editor-item').each(function() {

        const link  = $(this).attr('data-link');
        const match = /(?:^|\s)id-(\S+)/.exec(this.className);

        if(!isBlank(link)) {
            if(!index.byLink.has(link)) index.byLink.set(link, []);
            index.byLink.get(link).push(this);
        }

        if(match !== null) index.byId.set(match[1], this);

    });

    return index;

}

// All Content Editor rows of a requirement - several if it is reused. A requirement created here
// has no link before saving, so its single row is found by id instead.
function getChapterViewEditorRows(row) {

    return getChapterViewEditorRowsAll(row).not('.deleted');

}

// Locked rows (released revision or lock field, see setLockedStatus) are skipped by the save
// anyway, so they cannot be moved - the change would otherwise get lost without notice.
function isChapterViewRowMovable(row) {

    if(!chapterViewData.canMove) return false;

    const elemEditors = getChapterViewEditorRows(row);
    const fieldClass  = '.field-id-' + getChapterViewConfig().fieldIdChapter + '.field-editable';

    if(elemEditors.length === 0) return false;

    return elemEditors.toArray().every(function(elem) {
        return !$(elem).hasClass('locked') && ($(elem).find('.editor-item-advanced ' + fieldClass + ' input').length > 0);
    });

}

// Title and description are item-level like the chapter, so editing follows the same rules as
// moving: all editor rows of the requirement must exist and none may be locked.
function isChapterViewRowEditable(row) {

    if(!getChapterViewConfig().allowEdit) return false;

    const elemEditors = getChapterViewEditorRows(row);

    return (elemEditors.length > 0) && elemEditors.toArray().every(function(elem) { return !$(elem).hasClass('locked'); });

}

// Unsaved: moved to another chapter or register, edited here, created here (originalKey null) or deleted
function isChapterViewRowPending(row) {

    return isChapterViewChapterPending(row) || (row.registerKey !== row.originalRegisterKey) || (row.edited === true) || isChapterViewRowDeleted(row);

}

// The chapter value differs from the saved one: another chapter, or the same one in another
// spelling (renamed, e.g. "projekt" -> "Projekt", which the grouping key does not tell apart)
function isChapterViewChapterPending(row) {

    return (row.chapterKey !== row.originalKey) || (row.chapterLabel !== row.originalLabel);

}

// Like getChapterViewEditorRows, but including rows marked deleted
function getChapterViewEditorRowsAll(row) {

    if(chapterViewEditorIndex !== null) {
        if(isBlank(row.link)) return $(chapterViewEditorIndex.byId.get(String(row.editorId)) || []);
        return $(chapterViewEditorIndex.byLink.get(row.link) || []);
    }

    if(isBlank(row.link)) return $('#editor-content').children('.editor-item.id-' + row.editorId);

    return $('#editor-content').children('.editor-item').filter(function() {
        return $(this).attr('data-link') === row.link;
    });

}
function isChapterViewRowDeleted(row) {

    const elemEditors = getChapterViewEditorRowsAll(row);

    return (elemEditors.length > 0) && elemEditors.toArray().every(function(elem) { return $(elem).hasClass('deleted'); });

}

// Deleting removes the BOM link to the parent on save (removeBOMItems), so the parent's BOM must
// be changeable: not locked, or the root while it is WIP - otherwise the save would fail.
function isChapterViewRowDeletable(row) {

    if(!getChapterViewConfig().allowDelete) return false;

    const elemEditors = getChapterViewEditorRows(row);

    if(elemEditors.length === 0) return false;

    return elemEditors.toArray().every(function(elem) {
        const elemParent = getParent($(elem));
        return (elemParent === null) ? (bomPartsList[0].revision === 'WIP') : !elemParent.hasClass('locked');
    });

}

// Uses the Content Editor's own delete on every row of the requirement in this structure (all
// uses if reused), so saving removes the BOM links as if deleted there. A requirement created
// here and not saved yet is also cleared (as the editor's "delete forever"), the save skips it.
// Only asked to confirm when more than the row itself is affected: sub requirements, which the
// editor deletes along, or further uses of a reused requirement. Undo is possible until saved.
function deleteChapterViewRows(uids) {

    const labels = getChapterViewConfig().labels;

    for(let uid of uids) {

        const row = chapterViewData.rows.get(uid);

        if(isBlank(row) || isChapterViewRowDeleted(row) || !isChapterViewRowDeletable(row)) continue;

        const elemEditors   = getChapterViewEditorRows(row);
        const countChildren = elemEditors.toArray().reduce(function(sum, elem) { return sum + getChildren($(elem)).length; }, 0);
        const title         = row.details.TITLE || row.id;

        if((countChildren > 0) && !confirm(labels.confirmChildren.replace('{title}', title).replace('{count}', countChildren))) continue;
        if((elemEditors.length > 1) && !confirm(labels.confirmReused.replace('{title}', title).replace('{count}', elemEditors.length))) continue;

        elemEditors.each(function() {
            deleteContentEditorElement($(this));
            if(isBlank(row.link)) clearContentEditorElement($(this));
        });

    }

    if(uids.includes(chapterViewEditUid)) chapterViewEditUid = null;

    clearChapterViewSelection();
    renderChapterView();

}
function undoChapterViewDelete(row) {

    getChapterViewEditorRowsAll(row).each(function() {
        const elemUndo = $(this).find('.editor-item-recover .icon-undo').first();
        if(elemUndo.length > 0) undeleteContentEditorElement(elemUndo);
    });

    renderChapterView();

}

// undeleteContentEditorElement (apps/editor.js) adds 'deleted' to the Navigator row instead of
// removing it (addClass where removeClass is meant), so an undone row stayed marked deleted in the
// Navigator. Corrected here after the core function ran; the Content Editor row itself is fine.
const baseUndeleteContentEditorElement = undeleteContentEditorElement;

undeleteContentEditorElement = function(elemClicked) {

    const elemEditor = elemClicked.closest('.editor-item');

    baseUndeleteContentEditorElement(elemClicked);

    getMatchByIndex(elemEditor).removeClass('deleted');

};

function getChapterViewPendingCount() {

    if(chapterViewData === null) return 0;

    return Array.from(chapterViewData.rows.values()).filter(isChapterViewRowPending).length;

}

function renderChapterView() {

    chapterViewEditorIndex = buildChapterViewEditorIndex();

    try {
        renderChapterViewContent();
    } finally {
        chapterViewEditorIndex = null;
    }

}
function renderChapterViewContent() {

    const chapterConfig = getChapterViewConfig();
    const labels        = chapterConfig.labels;
    const elemContent   = $('#chapter-view-content');
    const scrollTop     = elemContent.find('.chapter-view-tab-contents').scrollTop() || 0;

    elemContent.html('');

    if(chapterViewData === null) return;

    removeChapterViewDeletedRows();

    // The view shows the state loaded with the structure, edits in the Content Editor are not
    // reflected until saved and reloaded - said once on top instead of reloading automatically.
    $('<div></div>').appendTo(elemContent)
        .addClass('chapter-view-hint')
        .text(labels.staleHint + (chapterViewData.canMove ? ' ' + labels.moveHint : ''));

    for(let fieldId of chapterViewData.missingFields) {
        $('<div></div>').appendTo(elemContent)
            .addClass('chapter-view-missing')
            .text(labels.missingField + ': ' + fieldId);
    }

    if(chapterConfig.allowMove && !chapterViewData.canMove && (chapterViewData.missingFields.length === 0)) {
        $('<div></div>').appendTo(elemContent)
            .addClass('chapter-view-missing')
            .text(labels.notEditable.replace('{field}', chapterConfig.fieldIdChapter));
    }

    if(chapterConfig.allowCreate && !chapterViewData.canCreate && (bomPartsList.length > 0) && (bomPartsList[0].revision !== 'WIP')) {
        $('<div></div>').appendTo(elemContent)
            .addClass('chapter-view-missing')
            .text(labels.rootNotWorking);
    }

    updateChapterViewPending();

    const registers = chapterViewData.registers.filter(function(register) {
        return !chapterConfig.hideEmptyRegisters || (register.count > 0);
    });

    if(registers.length === 0) return;

    // Framework tabs (framework/styles.css); enableTabs() only runs on page load, so the clicks
    // are bound here and handed to clickTab(), which matches tab and content by index.
    const elemTabs = $('<div></div>').appendTo(elemContent)
        .addClass('tabs')
        .addClass('chapter-view-tabs')
        .attr('data-tab-group', 'chapter-view-tab');

    // Drop bar: filled with the chapters of the dragged rows' register while dragging (see
    // insertChapterViewDragSource). It sits outside the scrolling list, so it stays in place
    // however far down the list the dragged rows come from.
    $('<div></div>').appendTo(elemContent)
        .attr('id', 'chapter-view-dropbar')
        .addClass('chapter-view-dropbar');

    const elemTabContents = $('<div></div>').appendTo(elemContent)
        .addClass('chapter-view-tab-contents');

    enableChapterViewAutoScroll(elemTabContents);

    for(let register of registers) {

        $('<div></div>').appendTo(elemTabs)
            .addClass('chapter-view-tab-label')
            .toggleClass('chapter-view-tab-empty', register.count === 0)
            .attr('data-register', register.key)
            .attr('data-label', register.label)
            .attr('data-total', register.count)
            .text(register.label + ' (' + register.count + ')')
            .click(function() {
                clearChapterViewSelection();
                clickTab($(this));
                storeChapterViewTab($(this).attr('data-register'));
            });

        const elemTabContent = $('<div></div>').appendTo(elemTabContents)
            .addClass('chapter-view-tab')
            .addClass('hidden');

        // Shown by applyChapterViewSearch while no requirement of this tab matches
        $('<div></div>').appendTo(elemTabContent)
            .addClass('chapter-view-nomatch')
            .addClass('hidden')
            .text(labels.noMatch);

        // An empty register still offers "No Chapter" to create the first requirement in it
        if(register.count === 0) {
            $('<div></div>').appendTo(elemTabContent)
                .addClass('chapter-view-empty')
                .text(labels.emptyRegister);
            if(!chapterViewData.canCreate || (register.key === 'unassigned')) continue;
        }

        insertChapterViewToolbar(elemTabContent, register);

        for(let chapter of getChapterViewChapters(register)) insertChapterViewChapter(elemTabContent, register, chapter);

    }

    const stored  = getStoredChapterViewTab();
    let   elemTab = elemTabs.children().filter(function() { return $(this).attr('data-register') === stored; });

    if(elemTab.length === 0) elemTab = elemTabs.children().first();

    clickTab(elemTab);

    applyChapterViewSearch();

    // Re-rendered after every move, so keep the reading position
    elemTabContents.scrollTop(scrollTop);

    updateChapterViewActions();

}

function updateChapterViewPending() {

    const count = getChapterViewPendingCount();

    $('#chapter-view-pending').text((count > 0) ? getChapterViewConfig().labels.pending.replace('{count}', count) : '');
    $('#chapter-view-save').toggleClass('hidden', (chapterViewData === null) || !chapterViewData.canMove);

}

// Chapters in configured order, requirements without chapter always last. While moving or
// creating is enabled, "No Chapter" is always there: as drop target to clear the chapter of a
// row, and to create a requirement without chapter (also in an empty register).
function getChapterViewChapters(register) {

    const chapterConfig = getChapterViewConfig();
    let   chapters      = Array.from(register.chapters.values()).filter(function(chapter) { return chapter.key !== ''; });
    const noChapter     = register.chapters.get('');

    if(chapterConfig.chapterSort === 'alphanumeric') {
        chapters.sort(function(a, b) { return a.label.localeCompare(b.label, undefined, { numeric : true }); });
    }

    const isTarget      = chapterViewData.canMove || chapterViewData.canCreate;

    if(!isBlank(noChapter) && ((noChapter.rows.length > 0) || isTarget)) {
        chapters.push({ key : '', label : chapterConfig.labels.noChapter, rows : noChapter.rows, isNoChapter : true });
    } else if(isBlank(noChapter) && isTarget) {
        register.chapters.set('', { key : '', label : '', rows : [] });
        chapters.push({ key : '', label : chapterConfig.labels.noChapter, rows : register.chapters.get('').rows, isNoChapter : true });
    }

    return chapters;

}

// Requirements by ID, those without ID at the end in loaded order
function sortChapterViewRows(rows) {

    return rows.slice().sort(function(a, b) {
        if(a.id === '') return (b.id === '') ? 0 : 1;
        if(b.id === '') return -1;
        return a.id.localeCompare(b.id, undefined, { numeric : true });
    });

}

// Toolbar on top of each tab: new chapter (while moving is possible) and collapse / expand all
// chapters of the tab, as in the Content Editor. With all collapsed, only the headings remain,
// which makes them reachable as drop targets in long lists.
function insertChapterViewToolbar(elemParent, register) {

    const labels      = getChapterViewConfig().labels;
    const elemToolbar = $('<div></div>').appendTo(elemParent).addClass('chapter-view-toolbar');

    if(chapterViewData.canMove) insertChapterViewNewChapter(elemToolbar, register);

    const setAll = function(collapse) {
        for(let chapter of getChapterViewChapters(register)) {
            const key = register.key + '|' + chapter.key;
            if(collapse) chapterViewCollapsed.add(key); else chapterViewCollapsed.delete(key);
        }
        renderChapterView();
    };

    const elemToggles = $('<div></div>').appendTo(elemToolbar).addClass('chapter-view-toolbar-toggles');

    $('<div></div>').appendTo(elemToggles)
        .addClass('button')
        .addClass('icon')
        .addClass('icon-minus')
        .attr('title', labels.collapseAll)
        .click(function() { setAll(true); });

    $('<div></div>').appendTo(elemToggles)
        .addClass('button')
        .addClass('icon')
        .addClass('icon-plus')
        .attr('title', labels.expandAll)
        .click(function() { setAll(false); });

}

// A chapter only exists through the requirements carrying it, so a new one is first created
// empty here as drop target; it is saved with the first row moved onto it.
function insertChapterViewNewChapter(elemParent, register) {

    const labels   = getChapterViewConfig().labels;
    const elemNew  = $('<div></div>').appendTo(elemParent).addClass('chapter-view-new');
    const elemName = $('<input></input>').appendTo(elemNew)
        .addClass('chapter-view-new-name')
        .attr('placeholder', labels.newChapter);

    const addChapter = function() {
        const label = elemName.val().trim();
        const key   = getChapterViewKey(label);
        if(label === '') return;
        if(!register.chapters.has(key)) register.chapters.set(key, { key : key, label : label, rows : [] });
        chapterViewCollapsed.delete(register.key + '|' + key);
        renderChapterView();
    };

    elemName.on('keydown', function(e) { if(e.key === 'Enter') addChapter(); });

    $('<div></div>').appendTo(elemNew)
        .addClass('button')
        .text(labels.addChapter)
        .click(addChapter);

}

function insertChapterViewChapter(elemParent, register, chapter) {

    const chapterConfig = getChapterViewConfig();
    const labels        = chapterConfig.labels;
    const collapseKey   = register.key + '|' + chapter.key;

    const elemChapter = $('<div></div>').appendTo(elemParent)
        .addClass('chapter-view-chapter')
        .toggleClass('chapter-view-chapter-none', chapter.isNoChapter === true)
        .toggleClass('collapsed', chapterViewCollapsed.has(collapseKey));

    const elemHeader = $('<div></div>').appendTo(elemChapter)
        .addClass('chapter-view-chapter-header')
        .append($('<span></span>').addClass('icon').addClass(chapterViewCollapsed.has(collapseKey) ? 'icon-chevron-right' : 'icon-chevron-down').addClass('chapter-view-chapter-toggle'))
        .append($('<span></span>').addClass('chapter-view-chapter-title').text(chapter.label))
        .append($('<span></span>').addClass('chapter-view-chapter-count').text('(' + chapter.rows.length + ')'))
        .click(function() {
            elemChapter.toggleClass('collapsed');
            if(elemChapter.hasClass('collapsed')) chapterViewCollapsed.add(collapseKey); else chapterViewCollapsed.delete(collapseKey);
            $(this).find('.chapter-view-chapter-toggle').toggleClass('icon-chevron-down').toggleClass('icon-chevron-right');
        });

    // Renaming writes CHAPTER like moving does, so it needs the same editable field
    if(chapterViewData.canMove && (chapter.isNoChapter !== true)) {
        $('<span></span>').insertAfter(elemHeader.children('.chapter-view-chapter-count'))
            .addClass('icon')
            .addClass('icon-edit')
            .addClass('chapter-view-chapter-rename')
            .attr('title', labels.renameChapter)
            .click(function(e) {
                e.stopPropagation();
                startChapterViewRename(elemHeader, register, chapter);
            });
    }

    if(chapterViewData.canMove) insertChapterViewDropTarget(elemChapter, register, chapter.key);

    if(chapter.rows.length > 0) insertChapterViewTable(elemChapter, register, chapter);

    // Not in "Unassigned", which has no REQ Level to preset
    if(chapterViewData.canCreate && (register.key !== 'unassigned')) insertChapterViewCreate(elemChapter, register, chapter);

}

function insertChapterViewTable(elemChapter, register, chapter) {

    const chapterConfig = getChapterViewConfig();
    const labels        = chapterConfig.labels;

    const elemTable = $('<table></table>').appendTo(elemChapter)
        .addClass('chapter-view-table');

    const elemHead = $('<tr></tr>').appendTo($('<thead></thead>').appendTo(elemTable));

    $('<th></th>').appendTo(elemHead).addClass('chapter-view-col-check');

    for(let column of chapterConfig.columns) {
        $('<th></th>').appendTo(elemHead)
            .addClass('chapter-view-col-' + column.fieldId)
            .text(column.label);
    }

    $('<th></th>').appendTo(elemHead).addClass('chapter-view-col-open');

    const elemBody = $('<tbody></tbody>').appendTo(elemTable);

    for(let row of sortChapterViewRows(chapter.rows)) {

        const isMovable   = isChapterViewRowMovable(row);
        const isEditable  = isChapterViewRowEditable(row);
        const isDeleted   = isChapterViewRowDeleted(row);
        const elemRow     = $('<tr></tr>').appendTo(elemBody)
            .addClass('chapter-view-row')
            .toggleClass('chapter-view-row-nolink', row.editorId === '')
            .toggleClass('chapter-view-row-deleted', isDeleted)
            .toggleClass('chapter-view-row-pending', isChapterViewRowPending(row))
            .toggleClass('selected', chapterViewSelection.has(row.uid))
            .attr('data-uid', row.uid)
            .attr('data-editor-id', row.editorId);

        // Click selects (Ctrl / Shift + click several), double-click edits; jumping into the
        // Content Editor is done by the open icon or the "Open in Editor" button
        elemRow.click(function(e) {
            selectChapterViewRow($(this), e.ctrlKey || e.metaKey, e.shiftKey);
        });

        if(isEditable) {
            elemRow.dblclick(function() {
                openChapterViewEdit(row.uid);
            });
        }

        if(isMovable) insertChapterViewDragSource(elemRow, register, row);

        const elemCheck = $('<td></td>').appendTo(elemRow).addClass('chapter-view-col-check');
        const actual    = getChapterViewValue(row.details, chapterConfig.fieldIdReqLevel);

        // Deleted rows offer undo where the delete was made (a row removed together with its
        // parent is restored by undoing the parent)
        if(isDeleted) {
            const canUndo = getChapterViewEditorRowsAll(row).find('.editor-item-recover .icon-undo').length > 0;
            $('<span></span>').appendTo(elemCheck)
                .addClass('icon')
                .addClass(canUndo ? 'icon-undo' : 'icon-delete')
                .addClass(canUndo ? 'chapter-view-row-undo' : 'chapter-view-row-lock')
                .attr('title', canUndo ? labels.undoDelete : labels.deletedByParent)
                .click(function(e) {
                    if(!canUndo) return;
                    e.stopPropagation();
                    undoChapterViewDelete(row);
                });
        } else if((chapterViewData.canMove || chapterConfig.allowEdit) && !isMovable && !isEditable) {
            $('<span></span>').appendTo(elemCheck)
                .addClass('icon')
                .addClass('icon-lock')
                .addClass('chapter-view-row-lock')
                .attr('title', labels.locked);
        }

        // Plausibility only, if a register defines reqLevel: the expected REQ Level is shown, never
        // corrected. Not configured while the registers are derived from REQ Level itself.
        if(chapterViewData.hasReqLevel && (register.reqLevel !== '') && (actual !== register.reqLevel)) {
            elemRow.addClass('chapter-view-row-mismatch');
            $('<span></span>').appendTo(elemCheck)
                .addClass('icon')
                .addClass('icon-warning')
                .attr('title', labels.levelMismatch.replace('{expected}', register.reqLevel).replace('{actual}', actual || '-'));
        }

        let searchText = [];

        for(let column of chapterConfig.columns) {
            const value = ((column.fieldId === 'ID') && (row.id === '') && isBlank(row.link)) ? labels.newId : getChapterViewValue(row.details, column.fieldId);
            const text  = getChapterViewText(value);
            searchText.push(text);
            $('<td></td>').appendTo(elemRow)
                .addClass('chapter-view-col-' + column.fieldId)
                .attr('title', text)
                .text(text);
        }

        // What the search field looks at: the texts shown in the columns
        elemRow.attr('data-search', searchText.join(' ').toLowerCase());

        const elemOpen = $('<td></td>').appendTo(elemRow).addClass('chapter-view-col-open');

        if(row.editorId !== '') {
            $('<span></span>').appendTo(elemOpen)
                .addClass('icon')
                .addClass('icon-open')
                .attr('title', labels.openInEditor)
                .click(function(e) {
                    e.stopPropagation();
                    jumpFromChapterView(row.editorId);
                });
        }

        if(chapterViewEditUid === row.uid) insertChapterViewEdit(elemBody, row, chapterConfig.columns.length + 2);

    }

}

// Edit area below the row: title and description, the latter in the same rich text editor as
// the Content Editor, so formatting is kept. Start values are taken from the editor row rather
// than the loaded state, so unsaved edits made in the Content Editor are not overwritten.
function openChapterViewEdit(uid) {

    chapterViewEditUid = uid;
    chapterViewSelection.clear();
    chapterViewSelection.add(uid);
    chapterViewLastClick = uid;

    renderChapterView();

    $('#chapter-view-content').find('.chapter-view-edit-title').first().focus();

}
function closeChapterViewEdit() {

    chapterViewEditUid = null;
    renderChapterView();

}
function insertChapterViewEdit(elemBody, row, colspan) {

    const labels     = getChapterViewConfig().labels;
    const elemEditor = getChapterViewEditorRows(row).first();
    const elemCell   = $('<td></td>')
        .attr('colspan', colspan)
        .appendTo($('<tr></tr>').addClass('chapter-view-edit-row').appendTo(elemBody));

    const elemEdit = $('<div></div>').appendTo(elemCell).addClass('chapter-view-edit');

    const elemTitle = $('<input></input>').appendTo(elemEdit)
        .addClass('chapter-view-edit-title')
        .attr('placeholder', labels.title)
        .val(elemEditor.find('.editor-item-title').first().val());

    const elemDescription = $('<div></div>').appendTo(elemEdit).addClass('chapter-view-edit-description');

    insertRichTextEditor(elemDescription, elemEditor.find('.editor-item-description .rte-input').first().html(), null, 'chapter-view-edit');

    const elemFields = insertChapterViewEditFields(elemEdit, elemEditor, row);

    const elemActions = $('<div></div>').appendTo(elemEdit).addClass('chapter-view-edit-actions');

    const apply = function() {
        const title   = elemTitle.val().trim();
        const changes = getChapterViewEditFieldChanges(elemFields);
        if(title === '') { elemTitle.addClass('chapter-view-input-missing').focus(); return; }
        // Without REQ Level the requirement would drop out of every register
        const level = changes.find(function(change) { return change.fieldId === getChapterViewConfig().fieldIdRegister; });
        if(!isBlank(level) && (level.display === '')) {
            elemFields.find('.field-id-' + level.fieldId + ' .picklist-input').first().addClass('chapter-view-input-missing').focus();
            return;
        }
        applyChapterViewEdit(row, title, elemDescription.find('.rte-input').html(), changes);
    };

    $('<div></div>').appendTo(elemActions).addClass('button').addClass('default').text(labels.apply).click(apply);
    $('<div></div>').appendTo(elemActions).addClass('button').text(labels.cancel).click(closeChapterViewEdit);

    // No stopPropagation on clicks here: picklists open through the framework's click handler on
    // document (framework/utils.js); the edit row itself has no click handlers to shield from
    elemTitle.on('keydown', function(e) {
        if(e.key === 'Enter') apply();
        if(e.key === 'Escape') closeChapterViewEdit();
    });

}

// Further fields (editFields, e.g. Source, Type, Priority) with the same controls as in Advanced
// Mode (insertField, incl. picklist search). Only fields editable in the editor row are offered;
// their current value is read from there, not from the loaded state. Multiple selections are not
// supported here. Own container class, as .editor-item-advanced is hidden outside Advanced Mode.
// The register field (REQ Level) moves the requirement to another tab and clears its chapter
// (see moveChapterViewRowToRegister), so it is only offered where moving is possible.
function insertChapterViewEditFields(elemEdit, elemEditor, row) {

    const chapterConfig = getChapterViewConfig();
    const elemFields    = $('<div></div>').appendTo(elemEdit).addClass('chapter-view-edit-fields');

    for(let fieldId of (chapterConfig.editFields || [])) {

        if((fieldId === chapterConfig.fieldIdRegister) && !isChapterViewRowMovable(row)) continue;

        const field      = (config.wsMain.advancedFields || []).find(function(field) { return field.fieldId === fieldId; });
        const elemSource = elemEditor.find('.editor-item-advanced .field-id-' + fieldId + '.field-editable').first();

        if(isBlank(field) || (elemSource.length === 0)) continue;

        const current = getFieldValue(elemSource);

        if(current.type === 'multi-select') continue;

        // Picklists need { link, title } to show the title and keep the link (see
        // insertFieldPicklistControls); rows loaded from the BOM view only carry the title
        const isPicklist = (current.type === 'single-select');
        const value      = !isPicklist ? (current.value || '') : (isBlank(current.display) ? '' : { link : current.value || current.display, title : current.display });

        const elemField = $('<div></div>').appendTo(elemFields).addClass('field');

        $('<div></div>').appendTo(elemField).addClass('field-label').text(field.def.name);

        const elemValue = $('<div></div>').appendTo(elemField)
            .addClass('field-value')
            .attr('data-initial', isPicklist ? (current.display || '') : (current.value || ''));

        insertField({ editable : true }, elemValue, Object.assign({}, field.def, { hasValue : true, setValue : value }), null, config.wsMain.picklists, false, false);

    }

    return elemFields;

}
function getChapterViewEditFieldChanges(elemFields) {

    let changes = [];

    elemFields.children('.field').each(function() {

        const elemValue  = $(this).children('.field-value');
        const result     = getFieldValue(elemValue);
        const isPicklist = (result.type === 'single-select');
        const display    = isPicklist ? (elemValue.find('.picklist-input').first().val() || '') : (result.value || '');

        if(display === elemValue.attr('data-initial')) return;

        // Search text typed into a picklist without choosing an option is no valid value
        if(isPicklist && (display !== '') && isBlank(result.value)) return;

        changes.push({ fieldId : result.fieldId, isPicklist : isPicklist, link : isPicklist ? (result.value || '') : '', display : display });

    });

    return changes;

}

// Writes title, description and changed further fields into all editor rows of the requirement
// (several if reused) and marks them changed, the same as typing in the Content Editor would;
// Navigator and pins are updated through the core's own helpers.
function applyChapterViewEdit(row, title, description, changes) {

    getChapterViewEditorRows(row).each(function() {

        const elemEditor = $(this);
        const elemTitle  = elemEditor.find('.editor-item-title').first();

        elemTitle.val(title).removeClass('missing');
        elemEditor.find('.editor-item-description .rte-input').first().html(description);

        for(let change of changes) {

            const elemTarget = elemEditor.find('.editor-item-advanced .field-id-' + change.fieldId + '.field-editable').first();

            if(change.isPicklist) {
                const elemInput = elemTarget.find('.picklist-input').first().val(change.display);
                if(isBlank(change.link)) elemInput.removeAttr('data-value'); else elemInput.attr('data-value', change.link);
            } else {
                elemTarget.find('input, textarea').first().val(change.display);
            }

            elemTarget.addClass('changed');

        }

        setChanged(elemEditor);
        updateTreeItemTitle(elemTitle);
        updatePin(elemTitle);

    });

    row.details.TITLE       = title;
    row.details.DESCRIPTION = description;
    row.edited              = true;

    for(let change of changes) row.details[change.fieldId] = change.display;

    const level = changes.find(function(change) { return change.fieldId === getChapterViewConfig().fieldIdRegister; });

    if(!isBlank(level)) moveChapterViewRowToRegister(row, level.display);

    closeChapterViewEdit();

}

// A new REQ Level moves the requirement to the matching tab, below "No Chapter": the chapters of
// one register mean nothing in another, so CHAPTER is cleared the same way a move in this view
// sets it (setChapterViewEditorValue). The view stays on the current tab, where the row is gone.
function moveChapterViewRowToRegister(row, levelTitle) {

    const source = chapterViewData.registers.find(function(register) { return register.key === row.registerKey; });
    const target = getChapterViewRegisterForLevel(levelTitle);

    if(isBlank(source) || (source === target)) return;

    const sourceChapter = source.chapters.get(row.chapterKey);

    if(!isBlank(sourceChapter) && sourceChapter.rows.includes(row)) sourceChapter.rows.splice(sourceChapter.rows.indexOf(row), 1);

    source.count--;

    if(!target.chapters.has('')) target.chapters.set('', { key : '', label : '', rows : [] });

    target.chapters.get('').rows.push(row);
    target.count++;

    row.registerKey  = target.key;
    row.chapterKey   = '';
    row.chapterLabel = '';

    setChapterViewEditorValue(row, '');

    chapterViewSelection.delete(row.uid);
    if(chapterViewLastClick === row.uid) chapterViewLastClick = null;

}

// Same matching as buildChapterViewData; a level without register goes to "Unassigned", which is
// only built when the loaded structure needs it, so it is added here if missing
function getChapterViewRegisterForLevel(levelTitle) {

    const chapterConfig = getChapterViewConfig();
    const key           = getChapterViewKey(levelTitle || '');

    const register = chapterViewData.registers.find(function(register) {
        return (register.key !== 'unassigned') && (getChapterViewKey(register.key) === key);
    });

    if(!isBlank(register)) return register;

    let unassigned = chapterViewData.registers.find(function(register) { return register.key === 'unassigned'; });

    if(isBlank(unassigned)) {
        unassigned = { key : 'unassigned', label : chapterConfig.labels.unassigned, reqLevel : '', chapters : new Map(), count : 0 };
        chapterViewData.registers.push(unassigned);
    }

    return unassigned;

}

// "+ New Requirement" below each chapter opens a small form; Title is required, REQ CATEGORY uses
// the same choices as a new row in the Content Editor (newChildCategoryChoices).
function insertChapterViewCreate(elemChapter, register, chapter) {

    const labels     = getChapterViewConfig().labels;
    const choices    = config.wsMain.newChildCategoryChoices || [];
    const elemCreate = $('<div></div>').appendTo(elemChapter).addClass('chapter-view-create');

    const elemOpen = $('<div></div>').appendTo(elemCreate)
        .addClass('chapter-view-create-open')
        .text(labels.newRequirement);

    const elemForm = $('<div></div>').appendTo(elemCreate)
        .addClass('chapter-view-create-form')
        .addClass('hidden');

    const elemTitle = $('<input></input>').appendTo(elemForm)
        .addClass('chapter-view-create-title')
        .attr('placeholder', labels.title);

    const elemDescription = $('<input></input>').appendTo(elemForm)
        .addClass('chapter-view-create-description')
        .attr('placeholder', labels.description);

    // Styled like the inputs; the framework's .button height clips the text of a select here
    const elemCategory = $('<select></select>').appendTo(elemForm)
        .addClass('chapter-view-create-category')
        .toggleClass('hidden', choices.length === 0);

    for(let choice of choices) elemCategory.append($('<option></option>').attr('value', choice.link).text(choice.label));

    // Own class instead of the editor's .missing: saveChanges() (apps/editor.js) aborts the save as
    // long as any element with .missing exists on the page, this form included
    const submit = function() {
        if(elemTitle.val().trim() === '') { elemTitle.addClass('chapter-view-input-missing').focus(); return; }
        createChapterViewRequirement(register, chapter.key, elemTitle.val().trim(), elemDescription.val().trim(), elemCategory.val());
    };

    $('<div></div>').appendTo(elemForm).addClass('button').addClass('default').text(labels.create).click(submit);
    $('<div></div>').appendTo(elemForm).addClass('button').text(labels.cancel).click(function() {
        elemForm.addClass('hidden');
        elemOpen.removeClass('hidden');
    });

    elemForm.find('input').on('keydown', function(e) {
        if(e.key === 'Enter') submit();
        if(e.key === 'Escape') { elemForm.addClass('hidden'); elemOpen.removeClass('hidden'); }
    });

    elemOpen.click(function() {
        elemOpen.addClass('hidden');
        elemForm.removeClass('hidden');
        elemTitle.focus();
    });

}

// Appends a new row at the end of the Content Editor on level 1 - saved as direct child of the
// root, where the hierarchy check does not apply. REQ Level (from the register) and chapter are
// passed as row data and their Advanced Fields marked changed, so createNewItems() sends them
// like a manual entry. The picklist value needs the option's link, looked up by its title in the
// picklists the editor already loaded for its Advanced Fields.
function createChapterViewRequirement(register, chapterKey, title, description, categoryLink) {

    const chapterConfig = getChapterViewConfig();
    const labels        = chapterConfig.labels;
    const chapter       = register.chapters.get(chapterKey);
    const levelOption   = getChapterViewPicklistOption(chapterConfig.fieldIdRegister, register.key);

    if(isBlank(chapter)) return;

    if(levelOption === null) {
        showErrorMessage(labels.toggle, labels.levelNotFound.replace('{value}', register.key));
        return;
    }

    let data = {
        TITLE       : title,
        DESCRIPTION : $('<div></div>').text(description).html()   // Plain text, escaped for the rich text field
    };

    data[chapterConfig.fieldIdRegister] = levelOption;
    data[chapterConfig.fieldIdChapter ] = chapter.label;

    const elemLast   = $('#editor-content').children('.editor-item').last();
    const elemEditor = insertContentEditorElement((elemLast.length > 0) ? elemLast : null, null, '', 'WIP', null, null, 1, data);

    setNumbersAndLevels();

    for(let fieldId of [ chapterConfig.fieldIdRegister, chapterConfig.fieldIdChapter ]) {
        elemEditor.find('.editor-item-advanced .field-id-' + fieldId + '.field-editable').addClass('changed');
    }

    // Rows with data get no REQ CATEGORY choice from the insertContentEditorElement wrap, so it
    // is added here with the value chosen in the form, still changeable in the Content Editor
    if(!isBlank(categoryLink)) setRequirementCategoryOption(elemEditor, categoryLink);

    let details = {};

    for(let column of chapterConfig.columns) details[column.fieldId] = null;

    details.TITLE                          = title;
    details.DESCRIPTION                    = description;
    details[chapterConfig.fieldIdRegister] = register.key;
    details[chapterConfig.fieldIdChapter ] = chapter.label;

    // originalKey null: a new requirement stays pending until saved, wherever it is moved to
    const row = {
        uid                 : 'new-' + elemEditor.attr('data-id'),
        link                : '',
        details             : details,
        id                  : '',
        editorId            : elemEditor.attr('data-id'),
        registerKey         : register.key,
        chapterKey          : chapterKey,
        chapterLabel        : chapter.label,
        originalRegisterKey : register.key,
        originalKey         : null,
        originalLabel       : ''
    };

    chapter.rows.push(row);
    chapterViewData.rows.set(row.uid, row);
    register.count++;

    renderChapterView();

}

// Drops rows whose requirement is gone from the Content Editor: one created here and deleted again
// before saving (it has no link to restore), or a saved one whose rows removeBOMItems took out of
// the editor once a save removed its BOM links. A saved one only marked deleted stays (undo).
function removeChapterViewDeletedRows() {

    for(let register of chapterViewData.registers) {
        for(let chapter of register.chapters.values()) {
            chapter.rows = chapter.rows.filter(function(row) {
                const exists = isBlank(row.link) ? (getChapterViewEditorRows(row).length > 0) : (getChapterViewEditorRowsAll(row).length > 0);
                if(exists) return true;
                chapterViewData.rows.delete(row.uid);
                register.count--;
                return false;
            });
        }
    }

}

function getChapterViewPicklistOption(fieldId, title) {

    const field = (config.wsMain.advancedFields || []).find(function(field) { return field.fieldId === fieldId; });

    if(isBlank(field) || isBlank(field.def.picklist)) return null;

    const picklist = (config.wsMain.picklists || []).find(function(picklist) { return !isBlank(picklist) && (picklist.link === field.def.picklist); });

    if(isBlank(picklist) || !Array.isArray(picklist.items)) return null;

    const option = picklist.items.find(function(item) { return getChapterViewKey(String(item.title)) === getChapterViewKey(title); });

    return isBlank(option) ? null : { link : option.link, title : option.title };

}

// Called from the storeNewItemLinks wrap above once the ID of a newly created item is known
function updateChapterViewRowId(elemEditor, requirementId) {

    if(chapterViewData === null) return;

    const row = chapterViewData.rows.get('new-' + elemEditor.attr('data-id'));

    if(isBlank(row)) return;

    row.id         = requirementId;
    row.details.ID = requirementId;

    if($('body').hasClass('chapter-view')) renderChapterView();

}

// Search field: hides rows that do not contain every typed word (case-insensitive, in the texts of
// the columns) and chapters without a match. Only toggles classes, the list is not rebuilt, so
// typing stays quick in long lists. Chapters with a match show open while searching without
// touching the collapsed state, the row being edited stays visible, and the drop bar still
// offers every chapter so that found rows can be moved anywhere.
function setChapterViewSearch(value) {

    chapterViewSearch = value;

    $('#chapter-view-search').val(value);
    $('#chapter-view-search-clear').toggleClass('hidden', value === '');

    clearChapterViewSelection();
    applyChapterViewSearch();

}
function applyChapterViewSearch() {

    const labels      = getChapterViewConfig().labels;
    const terms       = chapterViewSearch.toLowerCase().split(/\s+/).filter(function(term) { return term !== ''; });
    const isSearching = terms.length > 0;
    const elemTabs    = $('#chapter-view-content').find('.chapter-view-tab-label');

    $('#chapter-view').toggleClass('chapter-view-searching', isSearching);

    $('#chapter-view-content').find('.chapter-view-tab').each(function(tabIndex) {

        const elemTab    = $(this);
        let   countTab   = 0;

        elemTab.find('.chapter-view-chapter').each(function() {

            const elemChapter = $(this);
            const elemRows    = elemChapter.find('.chapter-view-row');
            let   countShown  = 0;

            elemRows.each(function() {

                const text   = $(this).attr('data-search') || '';
                const isEdit = ($(this).attr('data-uid') === chapterViewEditUid);
                const isShown = !isSearching || isEdit || terms.every(function(term) { return text.indexOf(term) >= 0; });

                $(this).toggleClass('chapter-view-row-filtered', !isShown);
                if(isShown) countShown++;

            });

            elemChapter.toggleClass('chapter-view-chapter-filtered', isSearching && (countShown === 0));
            elemChapter.find('.chapter-view-chapter-count').first().text('(' + (isSearching ? labels.searchCount.replace('{count}', countShown).replace('{total}', elemRows.length) : elemRows.length) + ')');

            countTab += countShown;

        });

        elemTab.find('.chapter-view-nomatch').toggleClass('hidden', !isSearching || (countTab > 0));

        const elemLabel = elemTabs.eq(tabIndex);

        elemLabel.text(elemLabel.attr('data-label') + ' (' + (isSearching ? labels.searchCount.replace('{count}', countTab).replace('{total}', elemLabel.attr('data-total')) : elemLabel.attr('data-total')) + ')');

    });

}

// Plain click selects only this row, Ctrl + click adds or removes it, Shift + click selects all
// rows between the last selected one and this one, in the order shown in the current tab.
// Locked rows can be selected too (e.g. to open them in the editor), moves skip them anyway.
function selectChapterViewRow(elemRow, isToggle, isRange) {

    const uid      = elemRow.attr('data-uid');
    const elemRows = elemRow.closest('.chapter-view-tab').find('.chapter-view-row').not('.chapter-view-row-filtered');

    if(isRange && (chapterViewLastClick !== null)) {
        const uids = elemRows.toArray().map(function(elem) { return $(elem).attr('data-uid'); });
        const from = uids.indexOf(chapterViewLastClick);
        const to   = uids.indexOf(uid);
        if((from >= 0) && (to >= 0)) {
            uids.slice(Math.min(from, to), Math.max(from, to) + 1).forEach(function(value) { chapterViewSelection.add(value); });
        }
    } else if(isToggle) {
        if(chapterViewSelection.has(uid)) chapterViewSelection.delete(uid); else chapterViewSelection.add(uid);
        chapterViewLastClick = uid;
    } else {
        chapterViewSelection.clear();
        chapterViewSelection.add(uid);
        chapterViewLastClick = uid;
    }

    $('#chapter-view-content').find('.chapter-view-row').each(function() {
        $(this).toggleClass('selected', chapterViewSelection.has($(this).attr('data-uid')));
    });

    updateChapterViewActions();

}
function clearChapterViewSelection() {

    chapterViewSelection.clear();
    chapterViewLastClick = null;
    $('#chapter-view-content').find('.chapter-view-row.selected').removeClass('selected');

    updateChapterViewActions();

}
function getChapterViewSelectedRow() {

    if((chapterViewData === null) || (chapterViewSelection.size !== 1)) return null;

    return chapterViewData.rows.get(Array.from(chapterViewSelection)[0]) || null;

}
function updateChapterViewActions() {

    const row = getChapterViewSelectedRow();

    $('#chapter-view-edit').toggleClass('disabled', (row === null) || !isChapterViewRowEditable(row));
    $('#chapter-view-open').toggleClass('disabled', (row === null) || (row.editorId === ''));

    const canDelete = (chapterViewData !== null) && Array.from(chapterViewSelection).some(function(uid) {
        const selected = chapterViewData.rows.get(uid);
        return !isBlank(selected) && !isChapterViewRowDeleted(selected) && isChapterViewRowDeletable(selected);
    });

    $('#chapter-view-delete').toggleClass('disabled', !canDelete);

}

// Native drag & drop. Dragging a selected row moves the whole selection, an unselected row moves
// alone. Drops are only accepted within the same register, as the register follows REQ Level.
function insertChapterViewDragSource(elemRow, register, row) {

    elemRow.attr('draggable', 'true')
        .on('dragstart', function(e) {
            if(!chapterViewSelection.has(row.uid)) {
                clearChapterViewSelection();
                chapterViewSelection.add(row.uid);
            }
            chapterViewDrag = { register : register, uids : Array.from(chapterViewSelection) };
            e.originalEvent.dataTransfer.effectAllowed = 'move';
            e.originalEvent.dataTransfer.setData('text/plain', row.id || row.uid); // Required by Firefox to start dragging
            $('#chapter-view').addClass('chapter-view-dragging');
            // Deferred: changing the layout within dragstart can make browsers cancel the drag
            setTimeout(function() { if(chapterViewDrag !== null) showChapterViewDropBar(register); }, 0);
        })
        .on('dragend', endChapterViewDrag);

}

// Also called on drop: the drop re-renders the view, and jQuery removes the dragend handler
// together with the old row, so dragend alone would leave the drag state behind
function endChapterViewDrag() {

    chapterViewDrag = null;
    $('#chapter-view').removeClass('chapter-view-dragging');
    $('.chapter-view-drop-target').removeClass('chapter-view-drop-target');
    $('#chapter-view-dropbar').html('').removeClass('visible');

}

// One drop field per chapter of the register, in the order shown below
function showChapterViewDropBar(register) {

    const labels      = getChapterViewConfig().labels;
    const elemDropBar = $('#chapter-view-dropbar').html('').addClass('visible');

    $('<div></div>').appendTo(elemDropBar)
        .addClass('chapter-view-dropbar-label')
        .text(labels.dropHint);

    for(let chapter of getChapterViewChapters(register)) {

        const elemChip = $('<div></div>').appendTo(elemDropBar)
            .addClass('chapter-view-dropbar-chip')
            .toggleClass('chapter-view-chapter-none', chapter.isNoChapter === true)
            .attr('title', chapter.label)
            .text(chapter.label + ' (' + chapter.rows.length + ')');

        insertChapterViewDropTarget(elemChip, register, chapter.key);

    }

}

// Scrolls the list while dragging near its upper or lower edge. dragover keeps firing while the
// pointer rests there, so the list scrolls on until the pointer moves away.
function enableChapterViewAutoScroll(elemList) {

    const edge = 60;
    const step = 20;

    elemList.on('dragover', function(e) {

        if(chapterViewDrag === null) return;

        const rect = this.getBoundingClientRect();
        const y    = e.originalEvent.clientY;

        if(y < rect.top + edge)         this.scrollTop -= step;
        else if(y > rect.bottom - edge) this.scrollTop += step;

    });

}

function insertChapterViewDropTarget(elemChapter, register, chapterKey) {

    elemChapter
        .on('dragover', function(e) {
            if((chapterViewDrag === null) || (chapterViewDrag.register !== register)) return;
            e.preventDefault();
            e.originalEvent.dataTransfer.dropEffect = 'move';
            elemChapter.addClass('chapter-view-drop-target');
        })
        .on('dragleave', function(e) {
            // dragleave also fires when moving over child elements of the chapter
            if(!elemChapter.get(0).contains(e.originalEvent.relatedTarget)) elemChapter.removeClass('chapter-view-drop-target');
        })
        .on('drop', function(e) {
            if((chapterViewDrag === null) || (chapterViewDrag.register !== register)) return;
            e.preventDefault();
            const uids = chapterViewDrag.uids;
            endChapterViewDrag();
            moveChapterViewRows(register, uids, chapterKey);
        });

}

// Inline rename in the chapter heading: Enter applies, Escape or leaving the field cancels (no
// apply on blur, as applying may ask for confirmation)
function startChapterViewRename(elemHeader, register, chapter) {

    const elemTitle = elemHeader.children('.chapter-view-chapter-title').addClass('hidden');
    let   isDone    = false;

    elemHeader.children('.chapter-view-chapter-rename').addClass('hidden');

    const elemInput = $('<input></input>').insertAfter(elemTitle)
        .addClass('chapter-view-chapter-rename-input')
        .val(chapter.label)
        .on('click dblclick', function(e) { e.stopPropagation(); });

    const finish = function(apply) {
        if(isDone) return;
        isDone = true;
        if(apply) renameChapterViewChapter(register, chapter.key, elemInput.val()); else renderChapterView();
    };

    elemInput
        .on('keydown', function(e) {
            if(e.key === 'Enter') { e.preventDefault(); finish(true); }
            if(e.key === 'Escape') finish(false);
        })
        .on('blur', function() { finish(false); })
        .focus()
        .select();

}

// A chapter only exists through the requirements carrying it, so renaming sets CHAPTER on all of
// them. Locked requirements cannot be changed and keep the old name, after confirmation (the
// chapter then splits until they are revised). A name that already exists in this register merges
// both, also after confirmation; a new name takes the old chapter's place in the order.
function renameChapterViewChapter(register, chapterKey, newLabel) {

    const labels  = getChapterViewConfig().labels;
    const chapter = register.chapters.get(chapterKey);
    const label   = newLabel.trim();
    const newKey  = getChapterViewKey(label);

    if(isBlank(chapter) || (label === '') || (label === chapter.label)) { renderChapterView(); return; }

    const movable     = chapter.rows.filter(isChapterViewRowMovable);
    const countLocked = chapter.rows.length - movable.length;

    if((countLocked > 0) && !confirm(labels.confirmRenameLocked.replace('{count}', countLocked).replace('{total}', chapter.rows.length).replace('{title}', chapter.label))) {
        renderChapterView();
        return;
    }

    // Same chapter in another spelling: relabel in place
    if(newKey === chapterKey) {
        chapter.label = label;
        for(let row of movable) {
            row.chapterLabel = label;
            setChapterViewEditorValue(row, label);
        }
        renderChapterView();
        return;
    }

    if(register.chapters.has(newKey)) {
        if(!confirm(labels.confirmMerge.replace('{title}', register.chapters.get(newKey).label))) { renderChapterView(); return; }
    } else {
        const entries = Array.from(register.chapters.entries());
        register.chapters.clear();
        for(let entry of entries) {
            if(entry[0] === chapterKey) register.chapters.set(newKey, { key : newKey, label : label, rows : [] });
            register.chapters.set(entry[0], entry[1]);
        }
    }

    if(chapterViewCollapsed.has(register.key + '|' + chapterKey)) chapterViewCollapsed.add(register.key + '|' + newKey);

    moveChapterViewRows(register, movable.map(function(row) { return row.uid; }), newKey);

    if(chapter.rows.length === 0) register.chapters.delete(chapterKey);

    renderChapterView();

}

function moveChapterViewRows(register, uids, targetKey) {

    const target = register.chapters.get(targetKey);

    if(isBlank(target)) return;

    for(let uid of uids) {

        const row = chapterViewData.rows.get(uid);

        if(isBlank(row) || (row.chapterKey === targetKey) || !isChapterViewRowMovable(row)) continue;

        const source = register.chapters.get(row.chapterKey);

        // Rows of other registers cannot be part of a selection, but guard against it anyway
        if(isBlank(source) || !source.rows.includes(row)) continue;

        source.rows.splice(source.rows.indexOf(row), 1);
        target.rows.push(row);
        row.chapterKey = targetKey;

        // Moved back to where it was saved: the original spelling is restored, not the target's
        row.chapterLabel = (targetKey === row.originalKey) ? row.originalLabel : target.label;

        setChapterViewEditorValue(row, row.chapterLabel);

    }

    clearChapterViewSelection();
    renderChapterView();

}

// Writes the chapter into the CHAPTER Advanced Field of all editor rows of the requirement and
// marks field and row as changed, exactly what a manual edit in Advanced Mode would do. A move
// back to the saved chapter only unmarks the field; the row itself may carry other changes.
function setChapterViewEditorValue(row, value) {

    const fieldClass = '.field-id-' + getChapterViewConfig().fieldIdChapter + '.field-editable';
    const isPending  = isChapterViewChapterPending(row);

    getChapterViewEditorRows(row).each(function() {

        const elemEditor = $(this);
        const elemField  = elemEditor.find('.editor-item-advanced ' + fieldClass).first();

        elemField.find('input').val(value);
        elemField.toggleClass('changed', isPending);

        if(isPending) setChanged(elemEditor);

    });

}

// DESCRIPTION is rich text; DOMParser yields its plain text without running scripts or loading
// images contained in it, unlike jQuery's .html() on a detached element.
function getChapterViewText(value) {

    if(value.indexOf('<') < 0) return value;

    const doc = new DOMParser().parseFromString(value, 'text/html');

    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();

}

// The last tab is remembered per structure; storage may be unavailable (private mode, policy)
function getChapterViewStorageKey() {

    return 'editor-chapter-view-tab:' + ((chapterViewData === null) ? '' : chapterViewData.root);

}
function storeChapterViewTab(registerKey) {

    try { localStorage.setItem(getChapterViewStorageKey(), registerKey); } catch(e) {}

}
function getStoredChapterViewTab() {

    try { return localStorage.getItem(getChapterViewStorageKey()); } catch(e) { return null; }

}

function isChapterViewAvailable() {

    return (chapterViewData !== null) && (editMode !== 'template') && $('#main').is(':visible');

}
function toggleChapterView() {

    if($('body').hasClass('chapter-view')) {
        closeChapterView();
        return;
    }

    if(!isChapterViewAvailable()) return;

    // Dashboard and chapter view both take the place of the Content Editor, only one at a time
    if($('body').hasClass('dashboard-mode')) toggleDashboard();

    $('body').addClass('chapter-view');
    $('#button-toggle-chapter-view').removeClass('toggle-off').addClass('toggle-on');

    // Locks may have changed in the Content Editor meanwhile (e.g. an item reused since)
    renderChapterView();

}
function closeChapterView() {

    $('body').removeClass('chapter-view');
    $('#button-toggle-chapter-view').removeClass('toggle-on').addClass('toggle-off');

}

const baseChapterToggleDashboard = toggleDashboard;

toggleDashboard = function() {

    if($('body').hasClass('chapter-view')) closeChapterView();

    baseChapterToggleDashboard();

};

// The save run ends here (see the dashboard wrap above), whether started from the Content Editor
// or from this view: moved, edited and created rows count as saved from now on. A failed edit of a single item is
// reported by editExistingItems itself; the view cannot tell which one, so it trusts the save.
const baseChapterUpdateAfterTemplateProcessing = updateAfterTemplateProcessing;

updateAfterTemplateProcessing = function() {

    baseChapterUpdateAfterTemplateProcessing();

    if(chapterViewData === null) return;

    const fieldId = getChapterViewConfig().fieldIdChapter;

    for(let register of chapterViewData.registers) {
        for(let chapter of register.chapters.values()) {
            for(let row of chapter.rows) {
                if(!isChapterViewRowPending(row)) continue;
                // A new requirement counts as saved once createNewItems stored its link
                if(isBlank(row.link)) {
                    const link = getChapterViewEditorRows(row).attr('data-link');
                    if(isBlank(link)) continue;
                    row.link = link;
                }
                row.originalRegisterKey = row.registerKey;
                row.originalKey         = row.chapterKey;
                row.originalLabel       = row.chapterLabel;
                row.details[fieldId]    = row.chapterLabel;   // Same object as in bomPartsList
                row.edited              = false;
            }
        }
    }

    renderChapterView();

};

// Jump to the requirement's row in the Content Editor, using the same helpers as a click on a
// Navigator row (selectBOMItem) or an editor row, and briefly highlight it.
function jumpFromChapterView(editorId) {

    const elemEditor = $('#editor-content').children('.editor-item.id-' + editorId).first();

    if(elemEditor.length === 0) {
        showErrorMessage(getChapterViewConfig().labels.toggle, getChapterViewConfig().labels.notFound);
        return;
    }

    closeChapterView();

    if($('.editor-item.max').length > 0) {
        $('.editor-item').removeClass('max').addClass('min');
        elemEditor.addClass('max').removeClass('min');
    } else scrollToElement(elemEditor);

    selectMatchingTreeItem(elemEditor);
    setSidePanel(elemEditor.attr('data-link'));

    elemEditor.addClass('chapter-view-highlight');

    setTimeout(function() { elemEditor.removeClass('chapter-view-highlight'); }, 2000);

}

// Specification Sync: RELATED SPECIFICATION (PARENT_SPECIFICATION) and further fields taken over
// from the specification are set by an existing on-demand action in Fusion Manage, run on the
// specification (config.specificationSync.scriptName). It was only started by hand in Fusion, so
// requirements created in the editor stayed without them. The editor runs that action instead of
// duplicating its logic (project vs. catalog, primary vs. reused use): with the combined "Sync"
// button, and on its own after a save that created or newly linked requirements. Not after every
// save, since the action rewrites the multi-value fields of every project requirement on each run.
let specificationSyncPending = false;

function getSpecificationSyncConfig() {

    return (!isBlank(config.specificationSync) && config.specificationSync.enabled) ? config.specificationSync : null;

}

// Rows without link are created, rows without edge id get linked by this save. Template mode is
// left out: links.root still points at the template there until the save has finished.
const baseSyncSaveChanges = saveChanges;

saveChanges = function() {

    const syncConfig = getSpecificationSyncConfig();

    if((syncConfig !== null) && syncConfig.afterSave && (editMode === 'existing')) {
        const hasNewRows = $('#editor-content').children('.editor-item').not('.deleted').toArray().some(function(elem) {
            return isBlank($(elem).attr('data-link')) || isBlank($(elem).attr('data-edgeid'));
        });
        if(hasNewRows) specificationSyncPending = true;
    }

    baseSyncSaveChanges();

};

// End of a complete save run (see the dashboard wrap above). A save aborted by the REQ Level check
// or an error keeps the flag, so the next successful save runs the action.
const baseSyncUpdateAfterTemplateProcessing = updateAfterTemplateProcessing;

updateAfterTemplateProcessing = function() {

    baseSyncUpdateAfterTemplateProcessing();

    if(specificationSyncPending) {
        specificationSyncPending = false;
        runSync(true);
    }

};

// Combined "Sync" button (inserted next to the reused sync above): first the specification sync,
// then the REUSED reconciliation, reported together in one message. After a save only the
// specification sync runs (onlySpecification). The button stays disabled while either runs.
function getSyncLabels() {

    const labels = (getSpecificationSyncConfig() || {}).labels || {};

    return {
        button  : labels.button  || 'Sync',
        running : labels.running || 'Syncing ...',
        title   : labels.title   || 'Sync',
        tooltip : labels.tooltip || ''
    };

}
function runSync(onlySpecification) {

    const labels     = getSyncLabels();
    const elemButton = $('#button-sync');

    if(elemButton.hasClass('disabled')) return;
    if(isBlank(links.root) || (editMode !== 'existing')) return;

    elemButton.addClass('disabled').text(labels.running);

    let messages = [];
    let hasError = false;

    const finish = function() {
        elemButton.removeClass('disabled').text(labels.button);
        if(messages.length === 0) return;
        if(hasError) showErrorMessage(labels.title, messages.join('<br>')); else showSuccessMessage(labels.title, messages.join('<br>'));
    };

    runSpecificationSync(function(isError, message) {

        if(!isBlank(message)) messages.push(message);
        hasError = hasError || isError;

        if(onlySpecification) { finish(); return; }

        syncReusedStatus(function(message) {
            messages.push(message);
            finish();
        });

    });

}

function runSpecificationSync(callback) {

    const syncConfig = getSpecificationSyncConfig();

    if(syncConfig === null) { callback(false, ''); return; }

    const labels = syncConfig.labels;
    const finish = function(isError, message) { callback(isError, 'Specification: ' + message); };

    Promise.all([
        $.get('/plm/workspace-scripts', { wsId : config.wsMain.workspaceId, useCache : true }),
        $.get('/plm/details', { link : links.root })
    ]).then(function(responses) {

        const name    = syncConfig.scriptName.trim().toLowerCase();
        const scripts = (responses[0].error || isBlank(responses[0].data)) ? [] : (responses[0].data.scripts || []);
        const script  = scripts.find(function(script) {
            return (script.scriptBehaviorType === 'ON_DEMAND') && [ script.uniqueName, script.displayName ].some(function(value) {
                return !isBlank(value) && (value.trim().toLowerCase() === name);
            });
        });

        if(isBlank(script)) { finish(true, labels.notFound.replace('{name}', syncConfig.scriptName)); return; }
        if(responses[1].error) { finish(true, responses[1].message); return; }

        // The open structure may be a sub structure (e.g. a REQP opened on its own); the action
        // only runs on a specification, so its RELATED SPECIFICATION is used then
        const sections = responses[1].data.sections;
        const category = getSectionFieldValue(sections, 'REQUIREMENT_TYPE', '', 'title');
        const specLink = (category === 'Specification') ? links.root : getSectionFieldValue(sections, 'PARENT_SPECIFICATION', '', 'link');

        if(isBlank(specLink)) { finish(true, labels.noSpec); return; }

        $.post('/plm/run-item-script', { link : specLink, scriptId : script.__self__.split('/').pop(), getDetails : 'true' }, function(response) {

            if(response.error) { finish(true, response.message); return; }

            // The action reports its outcome in the result field; aborts and errors are only
            // recognizable by its wording ("Abbruch", "Fehler")
            const result = String(getSectionFieldValue(response.data.sections, syncConfig.resultFieldId, '') || '');

            finish(/abbruch|fehler/i.test(result), result || syncConfig.scriptName);

        });

    });

}
