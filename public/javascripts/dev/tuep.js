// TÜP Dashboard (Stufe 1, nur lesend): Termin-Überwachungs-Plan der TTM-Projekte.
// Alle IDs und Texte kommen aus config (settings.js, applications.tuep). Es gibt keinen Schreibzugriff auf Fusion.

let tuepWorkspaces = { projects : null, positions : null, articles : null };
let tuepProject    = null;   // gewähltes Projekt: { dmsId, link, descriptor, state, gates }
let tuepRecords    = [];     // eine Zeile je Projekt, Artikel und Musterstufe (aufbereitet)
let tuepRows       = [];     // eine Zeile je Artikel (Pivot über die Musterstufen)
let tuepToday      = null;   // Stichtag (Mitternacht), einmal beim Laden gesetzt
let tuepState      = {};     // Auswahl und Filter der Projektansicht (tuepGetInitialState)


$(document).ready(function() {

    insertMenu();

    tuepWorkspaces.projects  = config.workspaceIds.projects  || common.workspaceIds.projects;
    tuepWorkspaces.positions = config.workspaceIds.positions;
    tuepWorkspaces.articles  = config.workspaceIds.articles  || common.workspaceIds.items;

    getFeatureSettings('tuep', [], function() {

        if(isBlank(tuepWorkspaces.positions)) {
            showStartupError({
                title        : tuepLabel('errorTitle'),
                details      : tuepLabel('errorNoPositions'),
                instructions : tuepLabel('errorNoPositionsInstruction')
            });
            return;
        }

        tuepToday = tuepGetToday();

        tuepStart();

    });

});


// Einstieg: mit ?dmsId=<Projekt> direkt ins Projekt, sonst Projektliste
function tuepStart() {

    $('#tuep-back').html(tuepLabel('backToProjects')).click(function() { tuepShowProjects(); });
    $('#tuep-export').html(tuepLabel('exportCsv')).click(function() { tuepExportCsv(); });

    if(!isBlank(urlParameters.dmsId)) tuepOpenProject(urlParameters.dmsId);
    else tuepShowProjects();

}

// Untertitel im Kopf: Projektdeskriptor in der Projektansicht, auf der Projektliste ausgeblendet
function tuepSetSubtitle(text) {

    const elemSubtitle = $('#header-subtitle');

    if(isBlank(text)) {
        elemSubtitle.addClass('hidden').html('');
    } else {
        elemSubtitle.removeClass('hidden').text(text);
        document.title = documentTitle + ': ' + text;
    }

}

// Hinweistext in einem Container (immer als Text, nie als HTML)
function tuepShowMessage(elemParent, text) {

    elemParent.empty();

    $('<div></div>').appendTo(elemParent).addClass('tuep-message').text(text);

}



// ---------------------------------------------------------------------------------------------------------------------------
//  PROJEKTLISTE
// ---------------------------------------------------------------------------------------------------------------------------

function tuepShowProjects() {

    tuepProject         = null;
    urlParameters.dmsId = '';

    history.replaceState(null, '', location.pathname);

    $('#tuep-project').addClass('hidden');
    $('#tuep-back, #tuep-export').addClass('hidden');
    $('#tuep-projects').removeClass('hidden');

    tuepSetSubtitle('');

    const elemProjects = $('#tuep-projects');

    tuepShowMessage(elemProjects, tuepLabel('loading'));

    tuepLoadProjects().then(function(projects) {
        tuepRenderProjects(elemProjects, projects);
    }).catch(function(error) {
        console.log(error);
        tuepShowMessage(elemProjects, tuepLabel('loadFailed'));
    });

}

function tuepRenderProjects(elemParent, projects) {

    elemParent.empty();

    $('<div></div>').appendTo(elemParent).addClass('tuep-title').text(tuepLabel('projectsTitle'));

    if(projects.length === 0) {
        tuepShowMessage(elemParent, tuepLabel('projectsEmpty'));
        return;
    }

    const showPhase = !isBlank(config.projectFieldIds.phase);

    const elemTable = $('<table></table>').appendTo(elemParent);
    const elemHead  = $('<tr></tr>').appendTo($('<thead></thead>').appendTo(elemTable));

    $('<th></th>').appendTo(elemHead).text(tuepLabel('projectColumn'));
    $('<th></th>').appendTo(elemHead).text(tuepLabel('stateColumn'));

    if(showPhase) $('<th></th>').appendTo(elemHead).text(tuepLabel('phaseColumn'));

    const elemBody = $('<tbody></tbody>').appendTo(elemTable);

    for(let project of projects) {

        const elemRow = $('<tr></tr>').appendTo(elemBody)
            .attr('data-dmsid', project.dmsId)
            .click(function() { tuepOpenProject($(this).attr('data-dmsid')); });

        $('<td></td>').appendTo(elemRow).text(project.descriptor);
        $('<td></td>').appendTo(elemRow).text(project.state);

        if(showPhase) $('<td></td>').appendTo(elemRow).text(project.phase);

    }

}



// ---------------------------------------------------------------------------------------------------------------------------
//  PROJEKTANSICHT
// ---------------------------------------------------------------------------------------------------------------------------

function tuepOpenProject(dmsId) {

    urlParameters.dmsId = dmsId;

    history.replaceState(null, '', location.pathname + '?dmsId=' + encodeURIComponent(dmsId));

    $('#tuep-projects').addClass('hidden');
    $('#tuep-project').removeClass('hidden');
    $('#tuep-back').removeClass('hidden');

    $('#tuep-head, #tuep-gates, #tuep-filters').empty();

    const elemMatrix = $('#tuep-matrix');

    tuepShowMessage(elemMatrix, tuepLabel('loading'));

    tuepLoadProject(dmsId).then(function(project) {

        tuepProject = project;
        tuepSetSubtitle(project.descriptor);

        return tuepLoadPositions(project);

    }).then(function(searchRows) {

        tuepToday = tuepGetToday();
        tuepSetData(searchRows);
        tuepRenderProject();

    }).catch(function(error) {
        console.log(error);
        tuepShowMessage(elemMatrix, tuepLabel('loadFailed'));
    });

}

function tuepRenderProject() {

    tuepState = tuepGetInitialState();

    $('#tuep-export').removeClass('hidden');

    tuepRenderHead();
    tuepBuildFilters();
    tuepRenderSide();
    tuepRefresh();

}

// Ausgangszustand beim Öffnen eines Projekts: keine Filter, Musterstufen deren Gate noch nicht erreicht ist sichtbar
function tuepGetInitialState() {

    return {
        gate           : '',     // Gate-Filter (Schlüssel), überschreibt die Auswahl der Musterstufen
        stage          : '',     // Filter Musterstufe, überschreibt die Auswahl der Musterstufen
        partClass      : '',
        changeType     : '',
        responsible    : '',
        supplier       : '',
        overdue        : false,
        conflicts      : false,
        critical       : false,
        search         : '',
        stagesVisible  : tuepGetDefaultStages(),
        selectedKey    : '',     // gewählte Matrixzeile (Artikel)
        selectedStage  : ''      // gewählte Musterstufe der Zeile
    };

}

// Standard: alle Musterstufen, deren Gate noch kein Ist-Datum hat; ohne solche alle
function tuepGetDefaultStages() {

    const stages = config.stages.filter(function(stage) {
        const gate = tuepGetGate(config.stageGate[stage]);
        return (gate === null || gate.actual === null);
    });

    return (stages.length > 0) ? stages : config.stages.slice();

}

// Musterstufen, die gerade ausgewertet und angezeigt werden: Gate-Filter, sonst Filter Musterstufe, sonst die Auswahl
function tuepGetEffectiveStages() {

    if(tuepState.gate  !== '') return tuepGetGateStages(tuepState.gate);
    if(tuepState.stage !== '') return [tuepState.stage];

    return config.stages.filter(function(stage) { return tuepState.stagesVisible.includes(stage); });

}

// Alles neu zeichnen, was von den Filtern abhängt
function tuepRefresh() {

    const rows = tuepGetFilteredRows();

    tuepRenderGates();
    tuepUpdateFilters(rows.length);
    tuepRenderMatrix(rows);

}

// Kopf: Projekt, Status, nächstes Gate und die Kennzahlen
function tuepRenderHead() {

    const kpis     = tuepGetKpis(tuepRows);
    const nextGate = tuepGetNextGate(tuepProject.gates);

    const elemHead = $('#tuep-head').empty();
    const elemInfo = $('<div></div>').appendTo(elemHead).addClass('tuep-head-info');

    $('<div></div>').appendTo(elemInfo).addClass('tuep-head-project').text(tuepProject.descriptor);

    const elemState = $('<div></div>').appendTo(elemInfo);
    $('<span></span>').appendTo(elemState).addClass('tuep-head-label').text(tuepLabel('headStatus') + ': ');
    $('<span></span>').appendTo(elemState).text(tuepProject.state);

    const elemGate = $('<div></div>').appendTo(elemInfo);
    $('<span></span>').appendTo(elemGate).addClass('tuep-head-label').text(tuepLabel('headNextGate') + ': ');
    $('<span></span>').appendTo(elemGate).text(tuepGetNextGateText(nextGate));

    const elemTiles = $('<div></div>').appendTo(elemHead).addClass('tuep-tiles');

    tuepAddTile(elemTiles, tuepLabel('kpiTotal')  , kpis.total  , '', '');
    tuepAddTile(elemTiles, tuepLabel('kpiOverdue'), kpis.overdue, '', (kpis.overdue > 0) ? 'tuep-tile-red' : '');
    tuepAddTile(elemTiles, tuepLabel('kpiWarning', { days : config.warningDays }), kpis.warning, '', (kpis.warning > 0) ? 'tuep-tile-yellow' : '');

    const released = (kpis.releasedPercent === null) ? tuepLabel('kpiNoData') : kpis.releasedPercent + ' %';
    const detail   = tuepLabel('kpiReleasedDetail', { done : kpis.releasedDone, total : kpis.releasedTotal });

    tuepAddTile(elemTiles, tuepLabel('kpiReleased'), released, detail, (kpis.releasedPercent === 100) ? 'tuep-tile-green' : '');
    tuepAddTile(elemTiles, tuepLabel('kpiConflicts'), kpis.conflicts, '', (kpis.conflicts > 0) ? 'tuep-tile-red' : '');

}
function tuepAddTile(elemParent, label, value, detail, className) {

    const elemTile = $('<div></div>').appendTo(elemParent).addClass('tuep-tile');

    if(className !== '') elemTile.addClass(className);

    $('<div></div>').appendTo(elemTile).addClass('tuep-tile-value').text(value);
    $('<div></div>').appendTo(elemTile).addClass('tuep-tile-label').text(label);

    if(detail !== '') $('<div></div>').appendTo(elemTile).addClass('tuep-tile-detail').text(detail);

}
function tuepGetNextGateText(gate) {

    if(gate === null) return tuepLabel('headNoGate');

    const days = tuepDayDiff(tuepToday, gate.date);

    let when = tuepLabel('gateToday');

    if(days > 0) when = tuepLabel('gateInDays'     , { days :  days });
    if(days < 0) when = tuepLabel('gateOverdueDays', { days : -days });

    return gate.key + ' ' + gate.label + ' · ' + tuepFormatDate(gate.date) + ' · ' + when;

}

// Gate-Leiste: geplant, erwartet und tatsächlich; Gates ohne Termin ausgegraut. Klick filtert auf die Musterstufen des Gates.
function tuepRenderGates() {

    const elemGates = $('#tuep-gates').empty();

    for(let gate of tuepProject.gates) {

        const stages = tuepGetGateStages(gate.key);

        const elemGate = $('<div></div>').appendTo(elemGates)
            .addClass('tuep-gate')
            .attr('data-gate', gate.key);

        if(!gate.isPlanned)                elemGate.addClass('tuep-gate-notplanned');
        if(gate.actual !== null)           elemGate.addClass('tuep-gate-reached');
        if(tuepState.gate === gate.key)    elemGate.addClass('tuep-gate-selected');

        if(stages.length > 0) {
            elemGate.addClass('tuep-gate-clickable')
                .attr('title', tuepLabel('gateFilterTitle'))
                .click(function() { tuepSetGateFilter($(this).attr('data-gate')); });
        }

        $('<div></div>').appendTo(elemGate).addClass('tuep-gate-key').text(gate.key);
        $('<div></div>').appendTo(elemGate).addClass('tuep-gate-label').text(gate.label);

        if(!gate.isPlanned) {
            $('<div></div>').appendTo(elemGate).addClass('tuep-gate-date').text(tuepLabel('gateNotPlanned'));
            continue;
        }

        tuepAddGateDate(elemGate, tuepLabel('gatePlanned') , gate.planned);
        tuepAddGateDate(elemGate, tuepLabel('gateExpected'), gate.expected);
        tuepAddGateDate(elemGate, tuepLabel('gateActual')  , gate.actual);

    }

}
function tuepAddGateDate(elemGate, label, date) {

    const elemDate = $('<div></div>').appendTo(elemGate).addClass('tuep-gate-date');

    $('<span></span>').appendTo(elemDate).text(label);
    $('<span></span>').appendTo(elemDate).text((date === null) ? '–' : tuepFormatDate(date));

}

// Musterstufen, die an das Gate gebunden sind (in der Reihenfolge der Settings)
function tuepGetGateStages(gateKey) {

    return config.stages.filter(function(stage) { return config.stageGate[stage] === gateKey; });

}

function tuepSetGateFilter(gateKey) {

    tuepState.gate = (tuepState.gate === gateKey) ? '' : gateKey;

    if(tuepState.gate !== '') tuepState.stage = '';

    tuepRefresh();

}



// ---------------------------------------------------------------------------------------------------------------------------
//  FILTER
//    Die Bedienelemente werden einmal je Projekt aufgebaut (die Eingabe behält so ihren Fokus), danach nur noch der Zustand nachgeführt.
//    Alle Filter wirken auf die geladenen Daten, es gibt keinen neuen Abruf.
// ---------------------------------------------------------------------------------------------------------------------------

function tuepBuildFilters() {

    const elemFilters = $('#tuep-filters').empty();

    // Zeile 1: Musterstufen ein- und ausblenden
    const elemStages = $('<div></div>').appendTo(elemFilters).addClass('tuep-filter-row');

    $('<span></span>').appendTo(elemStages).addClass('tuep-filter-label').text(tuepLabel('stagesTitle') + ':');

    for(let stage of config.stages) {

        $('<span></span>').appendTo(elemStages)
            .addClass('tuep-chip')
            .addClass('tuep-stage-chip')
            .attr('data-stage', stage)
            .text(stage)
            .click(function() { tuepToggleStage($(this).attr('data-stage')); });

    }

    // Zeile 2: Auswahlfilter, Schalter und Suche
    const elemSelects = $('<div></div>').appendTo(elemFilters).addClass('tuep-filter-row');

    tuepAddFilterSelect(elemSelects, 'stage'      , 'filterStage'      , config.stages);
    tuepAddFilterSelect(elemSelects, 'partClass'  , 'filterPartClass'  , tuepGetFilterValues('partClass'));
    tuepAddFilterSelect(elemSelects, 'changeType' , 'filterChangeType' , tuepGetFilterValues('changeType'));
    tuepAddFilterSelect(elemSelects, 'responsible', 'filterResponsible', tuepGetFilterValues('responsible'));
    tuepAddFilterSelect(elemSelects, 'supplier'   , 'filterSupplier'   , tuepGetFilterValues('supplier'));

    // Zeile 3: Schalter, Suche, Zähler
    const elemSwitches = $('<div></div>').appendTo(elemFilters).addClass('tuep-filter-row');

    tuepAddFilterSwitch(elemSwitches, 'overdue'  , 'filterOverdue');
    tuepAddFilterSwitch(elemSwitches, 'conflicts', 'filterConflicts');
    tuepAddFilterSwitch(elemSwitches, 'critical' , 'filterCritical');

    $('<input></input>').appendTo(elemSwitches)
        .addClass('tuep-filter-search')
        .attr('type', 'text')
        .attr('id', 'tuep-filter-search')
        .attr('placeholder', tuepLabel('filterSearch'))
        .on('input', function() {
            tuepState.search = $(this).val();
            tuepRefresh();
        });

    $('<span></span>').appendTo(elemSwitches)
        .addClass('tuep-chip')
        .attr('id', 'tuep-filter-gate')
        .click(function() { tuepSetGateFilter(tuepState.gate); });

    $('<span></span>').appendTo(elemSwitches)
        .addClass('tuep-chip')
        .attr('id', 'tuep-filter-reset')
        .text(tuepLabel('filterReset'))
        .click(function() { tuepResetFilters(); });

    $('<span></span>').appendTo(elemSwitches)
        .addClass('tuep-filter-count')
        .attr('id', 'tuep-filter-count');

}

// Auswahlwerte aus den geladenen Daten, sortiert
function tuepGetFilterValues(property) {

    let values = [];

    for(let record of tuepRecords) {
        if(!isBlank(record[property]) && !values.includes(record[property])) values.push(record[property]);
    }

    return values.sort(function(a, b) { return a.localeCompare(b, 'de', { numeric : true }); });

}

function tuepAddFilterSelect(elemParent, property, labelKey, values) {

    const elemSelect = $('<select></select>').appendTo(elemParent)
        .addClass('button')
        .attr('data-filter', property)
        .attr('title', tuepLabel(labelKey))
        .change(function() {
            tuepState[$(this).attr('data-filter')] = $(this).val();
            if(property === 'stage' && $(this).val() !== '') tuepState.gate = '';
            tuepRefresh();
        });

    $('<option></option>').appendTo(elemSelect).attr('value', '').text(tuepLabel(labelKey) + ': ' + tuepLabel('filterAll'));

    for(let value of values) {
        $('<option></option>').appendTo(elemSelect).attr('value', value).text(value);
    }

}

function tuepAddFilterSwitch(elemParent, property, labelKey) {

    $('<span></span>').appendTo(elemParent)
        .addClass('tuep-chip')
        .attr('data-switch', property)
        .text(tuepLabel(labelKey))
        .click(function() {
            const key = $(this).attr('data-switch');
            tuepState[key] = !tuepState[key];
            tuepRefresh();
        });

}

// Zustand der Bedienelemente nachführen, ohne sie neu aufzubauen
function tuepUpdateFilters(shownCount) {

    const effective  = tuepGetEffectiveStages();
    const overridden = (tuepState.gate !== '' || tuepState.stage !== '');

    $('.tuep-stage-chip').each(function() {
        const elemChip = $(this);
        elemChip.toggleClass('tuep-chip-selected', effective.includes(elemChip.attr('data-stage')));
        elemChip.toggleClass('tuep-chip-disabled', overridden);
    });

    $('.tuep-filter-row select').each(function() {
        $(this).val(tuepState[$(this).attr('data-filter')]);
    });

    $('[data-switch]').each(function() {
        $(this).toggleClass('tuep-chip-selected', tuepState[$(this).attr('data-switch')]);
    });

    $('#tuep-filter-gate')
        .toggleClass('hidden', tuepState.gate === '')
        .text(tuepLabel('filterGate', { gate : tuepState.gate }) + ' ×');

    $('#tuep-filter-reset').toggleClass('hidden', !tuepHasActiveFilters());

    $('#tuep-filter-count').text(tuepLabel('rowCount', { shown : shownCount, total : tuepRows.length }));

}

function tuepHasActiveFilters() {

    return (tuepState.gate !== '' || tuepState.stage !== '' || tuepState.partClass !== '' || tuepState.changeType !== ''
        || tuepState.responsible !== '' || tuepState.supplier !== '' || tuepState.overdue || tuepState.conflicts
        || tuepState.critical || tuepState.search !== '');

}

// Alle Filter zurücksetzen. Die Auswahl der Musterstufen und die gewählte Zeile bleiben.
function tuepResetFilters() {

    for(let key of [ 'gate', 'stage', 'partClass', 'changeType', 'responsible', 'supplier', 'search' ]) tuepState[key] = '';
    for(let key of [ 'overdue', 'conflicts', 'critical' ]) tuepState[key] = false;

    $('#tuep-filter-search').val('');

    tuepRefresh();

}

function tuepToggleStage(stage) {

    if(tuepState.gate !== '' || tuepState.stage !== '') return;

    const visible = tuepState.stagesVisible;

    if(visible.includes(stage)) visible.splice(visible.indexOf(stage), 1);
    else visible.push(stage);

    tuepRefresh();

}



// ---------------------------------------------------------------------------------------------------------------------------
//  MATRIX
// ---------------------------------------------------------------------------------------------------------------------------

// Zeilen für die Matrix. Alle Filter sind UND-verknüpft.
//  Gate- oder Stufenfilter: nur Zeilen, die in diesen Musterstufen etwas zu tun haben; «überfällig» und «Gate-Konflikt»
//  werden dann nur in diesen Stufen ausgewertet, sonst über alle Stufen (wie die Kennzahlen im Kopf).
//  Teileklasse, Änderungsart, Verantwortung und Lieferant treffen, wenn ein Datensatz der Zeile den Wert hat.
function tuepGetFilteredRows() {

    const stages     = tuepGetEffectiveStages();
    const overridden = (tuepState.gate !== '' || tuepState.stage !== '');
    const evaluated  = (overridden) ? stages : config.stages;
    const search     = tuepState.search.trim().toLowerCase();

    return tuepRows.filter(function(row) {

        if(overridden && !tuepRowRecords(row, stages).some(function(record) { return record.required; })) return false;

        for(let property of [ 'partClass', 'changeType', 'responsible', 'supplier' ]) {
            if(tuepState[property] !== '' && !row.list.some(function(record) { return record[property] === tuepState[property]; })) return false;
        }

        if(tuepState.overdue   && !tuepRowIsOverdue(row, evaluated))    return false;
        if(tuepState.conflicts && !tuepRowHasConflict(row, evaluated))  return false;
        if(tuepState.critical  && !row.critical)                        return false;

        if(search !== '') {
            if(!(row.articleNumber + ' ' + row.articleDescription).toLowerCase().includes(search)) return false;
        }

        return true;

    });

}

// Titel eines Termins: Soll, erledigt am und was die Ampel bedeutet
function tuepGetTermTip(label, term, due, done) {

    let lines = [ label ];

    if(due  !== null) lines.push(tuepLabel('tipDue' , { date : tuepFormatDate(due)  }));
    if(done !== null) lines.push(tuepLabel('tipDone', { date : tuepFormatDate(done) }));

    switch(term.color) {

        case 'green':
            if(term.delay > 0) lines.push(tuepLabel('tipDelay', { days : term.delay }));
            break;

        case 'red':
            lines.push(tuepLabel('tipOverdue', { days : term.days }));
            break;

        case 'yellow':
        case 'open':
            lines.push((term.days === 0) ? tuepLabel('tipDueToday') : tuepLabel('tipDueIn', { days : term.days }));
            break;

        default:
            lines.push((term.reason === 'notRequired') ? tuepLabel('tipNotRequired') : tuepLabel('tipNoDate'));

    }

    return lines.join('\n');

}

function tuepRenderMatrix(rows) {

    const elemMatrix = $('#tuep-matrix').empty();
    const stages     = tuepGetEffectiveStages();

    if(rows.length === 0) {
        tuepShowMessage(elemMatrix, tuepLabel('noResults'));
        return;
    }

    const fixedColumns = [ 'columnPosition', 'columnArticle', 'columnDescription', 'columnChangeType', 'columnPartClass', 'columnSupplier', 'columnResponsible' ];
    const stageColumns = [ 'columnOrder', 'columnComponent', 'columnRelease', 'columnReleaseState' ];

    const elemTable = $('<table></table>').appendTo(elemMatrix).addClass('tuep-table');
    const elemHead  = $('<thead></thead>').appendTo(elemTable);
    const elemHead1 = $('<tr></tr>').appendTo(elemHead);
    const elemHead2 = $('<tr></tr>').appendTo(elemHead);

    for(let column of fixedColumns) {
        $('<th></th>').appendTo(elemHead1).attr('rowspan', 2).text(tuepLabel(column));
    }

    for(let stage of stages) {

        const gateKey = config.stageGate[stage];

        $('<th></th>').appendTo(elemHead1)
            .addClass('tuep-stage-head')
            .attr('colspan', stageColumns.length)
            .text((isBlank(gateKey)) ? stage : stage + ' · ' + gateKey);

        for(let column of stageColumns) {
            $('<th></th>').appendTo(elemHead2).text(tuepLabel(column));
        }

    }

    const elemBody = $('<tbody></tbody>').appendTo(elemTable);
    const columns  = fixedColumns.length + (stages.length * stageColumns.length);

    let group = null;

    for(let row of rows) {

        if(group !== row.group) {

            group = row.group;

            const elemGroup = $('<tr></tr>').appendTo(elemBody).addClass('tuep-group');

            $('<td></td>').appendTo(elemGroup)
                .addClass('table-group-title')
                .attr('colspan', columns)
                .text((group === '') ? tuepLabel('noGroup') : group);

        }

        tuepRenderMatrixRow(elemBody, row, stages);

    }

}

function tuepRenderMatrixRow(elemBody, row, stages) {

    const elemRow = $('<tr></tr>').appendTo(elemBody)
        .addClass('tuep-row')
        .attr('data-key', row.key)
        .click(function(event) {
            tuepSelectRow($(this).attr('data-key'), $(event.target).closest('td').attr('data-stage'));
        });

    if(row.critical)                         elemRow.addClass('tuep-row-critical');
    if(tuepState.selectedKey === row.key)    elemRow.addClass('tuep-row-selected');

    const elemPosition = $('<td></td>').appendTo(elemRow).text((row.position === null) ? '' : row.position);

    if(row.critical) elemPosition.attr('title', tuepLabel('tipCritical'));

    const elemArticle = $('<td></td>').appendTo(elemRow);

    if(row.articleDmsId !== '') {
        $('<span></span>').appendTo(elemArticle)
            .addClass('tuep-link')
            .attr('data-dmsid', row.articleDmsId)
            .text(row.articleNumber)
            .click(function(event) {
                event.stopPropagation();
                openItemByID(tuepWorkspaces.articles, $(this).attr('data-dmsid'));
            });
    } else {
        elemArticle.text(row.articleNumber);
    }

    $('<td></td>').appendTo(elemRow).text(row.articleDescription);
    $('<td></td>').appendTo(elemRow).text(row.changeType);
    $('<td></td>').appendTo(elemRow).text(row.partClass);
    $('<td></td>').appendTo(elemRow).text(row.suppliers.join(', '));
    $('<td></td>').appendTo(elemRow).text(row.responsibles.join(', '));

    for(let stage of stages) {

        const record = row.stages[stage];

        if(typeof record === 'undefined' || !record.required) {
            for(let index = 0; index < 4; index++) {
                $('<td></td>').appendTo(elemRow).addClass('tuep-term-neutral').attr('data-stage', stage);
            }
            continue;
        }

        tuepRenderTermCell(elemRow, stage, record, 'order'    , tuepLabel('columnOrder')    );
        tuepRenderTermCell(elemRow, stage, record, 'component', tuepLabel('columnComponent'));
        tuepRenderTermCell(elemRow, stage, record, 'release'  , tuepLabel('columnRelease')  );

        const elemState = $('<td></td>').appendTo(elemRow).addClass('tuep-term-neutral').attr('data-stage', stage).text(record.releaseState);

        if(record.releaseState !== '') elemState.attr('title', tuepLabel('tipReleaseState', { state : record.releaseState }));

    }

}

// Zelle eines Termins: Soll-Datum, Farbe der Ampel, Details im Tooltip
function tuepRenderTermCell(elemRow, stage, record, kind, label) {

    const term = record[kind];
    const info = record.status[kind];
    const date = (term.due !== null) ? term.due : term.done;

    const elemCell = $('<td></td>').appendTo(elemRow)
        .addClass('tuep-term-' + info.color)
        .attr('data-stage', stage)
        .text(tuepFormatDate(date));

    let tip = tuepGetTermTip(label, info, term.due, term.done);

    if(kind === 'order') {
        if(record.quantity   !== '') tip += '\n' + tuepLabel('tipQuantity', { quantity : record.quantity });
        if(record.erpOrderNo !== '') tip += '\n' + tuepLabel('tipOrderNo', { orderNo : record.erpOrderNo });
    }

    if(kind === 'release' && record.conflict !== null) {

        const gate = tuepGetGate(record.conflict.gate);

        elemCell.addClass('tuep-conflict');

        tip += '\n' + tuepLabel('tipConflict', {
            due      : tuepFormatDate(term.due),
            gate     : gate.key,
            gateDate : tuepFormatDate(record.conflict.gateDate)
        });

    }

    elemCell.attr('title', tip);

}



// ---------------------------------------------------------------------------------------------------------------------------
//  TEXTE
// ---------------------------------------------------------------------------------------------------------------------------

// Text aus den Settings, {name} wird durch den Wert aus values ersetzt
function tuepLabel(key, values) {

    let text = config.labels[key];

    if(typeof text === 'undefined') text = key;

    if(typeof values !== 'undefined') {
        for(let name of Object.keys(values)) {
            text = text.split('{' + name + '}').join(values[name]);
        }
    }

    return text;

}



// ---------------------------------------------------------------------------------------------------------------------------
//  DATUM
// ---------------------------------------------------------------------------------------------------------------------------

// Stichtag: heute um Mitternacht (Ortszeit)
function tuepGetToday() {

    const now = new Date();

    return new Date(now.getFullYear(), now.getMonth(), now.getDate());

}

// 'JJJJ-MM-TT' (mit oder ohne Uhrzeit) oder 'TT.MM.JJJJ' als Datum um Mitternacht, sonst null
function tuepParseDate(value) {

    if(value === null || typeof value === 'undefined') return null;

    const text = String(value).trim();

    let match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if(match !== null) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

    match = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if(match !== null) return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));

    return null;

}

// Datum als TT.MM.JJJJ, leer wenn kein Datum
function tuepFormatDate(date) {

    if(date === null || typeof date === 'undefined') return '';

    const day   = ('0' + date.getDate()).slice(-2);
    const month = ('0' + (date.getMonth() + 1)).slice(-2);

    return day + '.' + month + '.' + date.getFullYear();

}

// Kalendertage von from bis to (negativ, wenn to vor from liegt)
function tuepDayDiff(from, to) {

    return Math.round((to.getTime() - from.getTime()) / 86400000);

}



// ---------------------------------------------------------------------------------------------------------------------------
//  FELDWERTE EINER ZEILE AUS /plm/search  (row.data[fieldId] = { value, displayValue })
// ---------------------------------------------------------------------------------------------------------------------------

function tuepFieldData(row, fieldId) {

    if(isBlank(fieldId)) return { value : '', displayValue : '' };

    const data = row.data[fieldId];

    if(typeof data === 'undefined' || data === null) return { value : '', displayValue : '' };

    return data;

}

// Anzeigetext: formatierter Wert, sonst der Rohwert
function tuepFieldText(row, fieldId) {

    const data = tuepFieldData(row, fieldId);

    if(!isBlank(data.displayValue)) return String(data.displayValue).trim();
    if(!isBlank(data.value)       ) return String(data.value).trim();

    return '';

}

function tuepFieldDate(row, fieldId) {

    const data = tuepFieldData(row, fieldId);

    return tuepParseDate(data.value) || tuepParseDate(data.displayValue);

}

function tuepFieldFlag(row, fieldId) {

    const data = tuepFieldData(row, fieldId);

    for(let value of [data.value, data.displayValue]) {
        if(['true', '1', 'yes', 'ja', 'y', 'x'].includes(String(value).trim().toLowerCase())) return true;
    }

    return false;

}

// Item-ID aus dem Wert eines Verknüpfungsfeldes (reine Zahl, API-Link oder Objekt), sonst ''
function tuepLinkId(value) {

    if(value === null || typeof value === 'undefined') return '';

    if(typeof value === 'object') value = value.dmsId || value.link || '';

    const text = String(value).trim();

    if(/^\d+$/.test(text)) return text;

    const match = text.match(/\/items\/(\d+)/);

    return (match === null) ? '' : match[1];

}

// Artikeldeskriptor in Artikel-Nr. und Bezeichnung trennen
function tuepSplitArticle(descriptor) {

    const separator = config.articleSeparator;
    const index     = (isBlank(separator)) ? -1 : descriptor.indexOf(separator);

    if(index < 0) return [descriptor, ''];

    return [descriptor.substring(0, index), descriptor.substring(index + separator.length)];

}



// ---------------------------------------------------------------------------------------------------------------------------
//  DATEN LADEN  (nur lesend, über den /plm-Wrapper)
// ---------------------------------------------------------------------------------------------------------------------------

// Alle Seiten einer Suche nacheinander holen. Die Gesamtzahl ist nicht bekannt, die letzte Seite ist die erste mit weniger Zeilen als pageSize.
function tuepSearchAll(params) {

    return new Promise(function(resolve, reject) {

        let rows = [];

        const loadPage = function(pageNo) {

            params.pageNo   = pageNo;
            params.pageSize = config.pageSize;

            $.post('/plm/search', params, function(response) {

                if(response.error) {
                    printResponseErrorMessagesToConsole(response);
                    reject(response);
                    return;
                }

                const page = response.data.row || [];

                rows = rows.concat(page);

                if(page.length < config.pageSize) {
                    resolve(rows);
                } else if(pageNo >= config.maxPages) {
                    console.log('!! tuep: Abbruch nach ' + config.maxPages + ' Seiten, es kann Positionen fehlen (settings: maxPages).');
                    resolve(rows);
                } else {
                    loadPage(pageNo + 1);
                }

            }).fail(reject);

        };

        loadPage(1);

    });

}

// Projekt mit Gate-Terminen (ein Aufruf)
function tuepLoadProject(dmsId) {

    return new Promise(function(resolve, reject) {

        $.get('/plm/details', { wsId : tuepWorkspaces.projects, dmsId : dmsId }, function(response) {

            if(response.error) {
                printResponseErrorMessagesToConsole(response);
                reject(response);
                return;
            }

            const state = (isBlank(response.data.currentState)) ? '' : response.data.currentState.title;

            resolve({
                dmsId      : dmsId,
                link       : '/api/v3/workspaces/' + tuepWorkspaces.projects + '/items/' + dmsId,
                descriptor : response.data.title,
                state      : state,
                gates      : tuepGetGates(response.data.sections)
            });

        }).fail(reject);

    });

}

// Felder der TÜP-Positionen: alle in den Settings eingetragenen Feld-IDs
function tuepGetPositionFields() {

    let result = [];

    for(let fieldId of Object.values(config.fieldIds)) {
        if(!isBlank(fieldId) && !result.includes(fieldId)) result.push(fieldId);
    }

    return result;

}

// Eine gefilterte Abfrage nach dem Projekt, mit Paging (keine Einzelabfragen je Position oder Artikel)
function tuepLoadPositions(project) {

    const filter = config.projectFilter;

    const params = {
        wsId   : tuepWorkspaces.positions,
        fields : tuepGetPositionFields(),
        sort   : [ config.fieldIds.position ],
        filter : [{
            field      : config.fieldIds.project,
            type       : filter.type,
            comparator : filter.comparator,
            value      : (filter.value === 'dmsId') ? project.dmsId : project.descriptor
        }]
    };

    return tuepSearchAll(params);

}

// Aktive TTM-Projekte (Status aus projectStatesExcluded ausgeblendet)
function tuepLoadProjects() {

    let fields = [ 'DESCRIPTOR', config.projectFieldIds.state ];

    if(!isBlank(config.projectFieldIds.phase)) fields.push(config.projectFieldIds.phase);

    return tuepSearchAll({
        wsId   : tuepWorkspaces.projects,
        fields : fields,
        sort   : [ 'DESCRIPTOR' ]
    }).then(function(rows) {

        let projects = [];

        for(let row of rows) {

            const state = tuepFieldText(row, config.projectFieldIds.state);

            if(config.projectStatesExcluded.includes(state)) continue;

            projects.push({
                dmsId      : String(row.dmsId),
                descriptor : tuepFieldText(row, 'DESCRIPTOR'),
                state      : state,
                phase      : tuepFieldText(row, config.projectFieldIds.phase)
            });

        }

        return projects;

    });

}



// ---------------------------------------------------------------------------------------------------------------------------
//  GATES
// ---------------------------------------------------------------------------------------------------------------------------

// Gates aus den Projektfeldern. Ohne Feld oder ohne Wert: alle Termine null, das Gate gilt als «nicht geplant».
function tuepGetGates(sections) {

    let gates = [];

    for(let gate of config.gates) {

        const planned  = tuepGetGateDate(sections, gate.planned);
        const expected = tuepGetGateDate(sections, gate.expected);
        const actual   = tuepGetGateDate(sections, gate.actual);

        gates.push({
            key      : gate.key,
            label    : gate.label,
            planned  : planned,
            expected : expected,
            actual   : actual,
            date     : expected || planned,   // massgebend für den Gate-Bezug: erwartet, sonst geplant
            isPlanned: (planned !== null || expected !== null || actual !== null)
        });

    }

    return gates;

}
function tuepGetGateDate(sections, fieldId) {

    if(isBlank(fieldId)) return null;

    return tuepParseDate(getSectionFieldValue(sections, fieldId, ''));

}
function tuepGetGate(key) {

    if(tuepProject === null) return null;

    for(let gate of tuepProject.gates) {
        if(gate.key === key) return gate;
    }

    return null;

}

// Nächstes Gate: das erste ohne Ist-Datum, das einen Termin hat (erwartet, sonst geplant)
function tuepGetNextGate(gates) {

    for(let gate of gates) {
        if(gate.actual === null && gate.date !== null) return gate;
    }

    return null;

}



// ---------------------------------------------------------------------------------------------------------------------------
//  AMPEL JE TERMIN
//    grün    erledigt (Freigabe: zusätzlich Status erteilt oder bedingt erteilt)
//    rot     Soll vor heute und nicht erledigt
//    gelb    Soll innerhalb der Vorwarnfrist (warningDays Kalendertage, heute eingeschlossen)
//    open    Soll liegt später, keine Warnung
//    neutral kein Soll-Datum oder Stufe nicht nötig
// ---------------------------------------------------------------------------------------------------------------------------

function tuepGetTermStatus(due, done, required, completed) {

    if(!required) return { color : 'neutral', reason : 'notRequired' };

    if(completed) {

        const delay = (due !== null && done !== null) ? tuepDayDiff(due, done) : 0;

        return { color : 'green', delay : (delay > 0) ? delay : 0 };

    }

    if(due === null) return { color : 'neutral', reason : 'noDate' };

    const days = tuepDayDiff(tuepToday, due);

    if(days < 0                     ) return { color : 'red'   , days : -days };
    if(days <= config.warningDays   ) return { color : 'yellow', days : days  };

    return { color : 'open', days : days };

}

// Aus einer Zeile des Workspace «TÜP-Positionen» einen Datensatz machen, inklusive Ampeln und Gate-Konflikt
function tuepBuildRecord(row) {

    const f = config.fieldIds;

    const articleData  = tuepFieldData(row, f.article);
    const descriptor   = tuepFieldText(row, f.article);
    const articleParts = tuepSplitArticle(descriptor);

    const position = Number(tuepFieldText(row, f.position));

    let record = {
        dmsId              : String(row.dmsId),
        link               : '/api/v3/workspaces/' + tuepWorkspaces.positions + '/items/' + row.dmsId,
        articleDmsId       : tuepLinkId(articleData.value),
        articleNumber      : articleParts[0],
        articleDescription : articleParts[1],
        position           : (isNaN(position) || tuepFieldText(row, f.position) === '') ? null : position,
        group              : tuepFieldText(row, f.group),
        changeType         : tuepFieldText(row, f.changeType),
        partClass          : tuepFieldText(row, f.partClass),
        stage              : tuepFieldText(row, f.stage),
        required           : tuepFieldFlag(row, f.required),
        quantity           : tuepFieldText(row, f.quantity),
        responsible        : tuepFieldText(row, f.responsible),
        supplier           : tuepFieldText(row, f.supplier),
        erpOrderNo         : tuepFieldText(row, f.erpOrderNo),
        critical           : tuepFieldFlag(row, f.critical),
        comment            : tuepFieldText(row, f.comment),
        releaseState       : tuepFieldText(row, f.releaseStatus),
        order              : { due : tuepFieldDate(row, f.orderDue)    , done : tuepFieldDate(row, f.orderDone)     },
        component          : { due : tuepFieldDate(row, f.componentDue), done : tuepFieldDate(row, f.componentDone) },
        release            : { due : tuepFieldDate(row, f.releaseDue)  , done : tuepFieldDate(row, f.releaseDone)   }
    };

    record.articleKey = (record.articleDmsId !== '') ? record.articleDmsId : descriptor;

    tuepSetRecordStatus(record);

    return record;

}

// Ampel je Termin und Gate-Konflikt (Freigabe-Soll nach dem Gate-Datum der Musterstufe)
function tuepSetRecordStatus(record) {

    const released = config.releasedStates.includes(record.releaseState);

    record.status = {
        order     : tuepGetTermStatus(record.order.due    , record.order.done    , record.required, record.order.done     !== null),
        component : tuepGetTermStatus(record.component.due, record.component.done, record.required, record.component.done !== null),
        release   : tuepGetTermStatus(record.release.due  , record.release.done  , record.required, record.release.done   !== null && released)
    };

    record.isOverdue = false;
    record.isWarning = false;

    for(let term of Object.values(record.status)) {
        if(term.color === 'red'   ) record.isOverdue = true;
        if(term.color === 'yellow') record.isWarning = true;
    }

    record.conflict = null;

    const gate = tuepGetGate(config.stageGate[record.stage]);

    if(record.required && gate !== null && gate.date !== null && record.release.due !== null) {
        if(record.release.due.getTime() > gate.date.getTime()) {
            record.conflict = { gate : gate.key, gateDate : gate.date };
        }
    }

}



// ---------------------------------------------------------------------------------------------------------------------------
//  PIVOT UND KENNZAHLEN
// ---------------------------------------------------------------------------------------------------------------------------

// Zeilen der Suche in Datensätze und Matrixzeilen (eine je Artikel) umwandeln
function tuepSetData(searchRows) {

    tuepRecords = [];

    let ignored = 0;

    for(let searchRow of searchRows) {

        const record = tuepBuildRecord(searchRow);

        if(!config.stages.includes(record.stage)) {
            ignored++;
            continue;
        }

        tuepRecords.push(record);

    }

    if(ignored > 0) console.log('!! tuep: ' + ignored + ' Position(en) mit unbekannter Musterstufe ignoriert (settings: stages).');

    tuepRows = tuepBuildRows(tuepRecords);

}

function tuepFirstValue(records, property) {

    for(let record of records) {
        if(!isBlank(record[property])) return record[property];
    }

    return '';

}

function tuepUniqueValues(records, property) {

    let result = [];

    for(let record of records) {
        if(!isBlank(record[property]) && !result.includes(record[property])) result.push(record[property]);
    }

    return result;

}

// Eine Zeile je Artikel. Die Datensätze liegen je Musterstufe unter row.stages[stage].
function tuepBuildRows(records) {

    let rows   = [];
    let byKey  = {};
    let sorted = records.slice().sort(function(a, b) {
        return config.stages.indexOf(a.stage) - config.stages.indexOf(b.stage);
    });

    for(let record of sorted) {

        if(!byKey.hasOwnProperty(record.articleKey)) {
            byKey[record.articleKey] = { key : record.articleKey, list : [], stages : {} };
            rows.push(byKey[record.articleKey]);
        }

        const row = byKey[record.articleKey];

        row.list.push(record);
        row.stages[record.stage] = record;

    }

    for(let row of rows) {

        const first = row.list[0];

        row.articleDmsId       = tuepFirstValue(row.list, 'articleDmsId');
        row.articleNumber      = first.articleNumber;
        row.articleDescription = first.articleDescription;
        row.position           = (first.position !== null) ? first.position : null;
        row.group              = tuepFirstValue(row.list, 'group');
        row.changeType         = tuepFirstValue(row.list, 'changeType');
        row.partClass          = tuepFirstValue(row.list, 'partClass');
        row.suppliers          = tuepUniqueValues(row.list, 'supplier');
        row.responsibles       = tuepUniqueValues(row.list, 'responsible');
        row.critical           = row.list.some(function(record) { return record.critical; });

        for(let record of row.list) {
            if(row.position === null && record.position !== null) row.position = record.position;
        }

    }

    return tuepSortRows(rows);

}

// Gruppen nach ihrer kleinsten Positionsnummer (ohne Gruppe zuletzt), innerhalb der Gruppe nach Position und Artikel-Nr.
function tuepSortRows(rows) {

    const rank = function(value) { return (value === null) ? Number.MAX_SAFE_INTEGER : value; };

    let groupRank = {};

    for(let row of rows) {
        const current = groupRank.hasOwnProperty(row.group) ? groupRank[row.group] : Number.MAX_SAFE_INTEGER;
        groupRank[row.group] = Math.min(current, rank(row.position));
    }

    return rows.slice().sort(function(a, b) {

        if(a.group !== b.group) {
            if(a.group === '') return 1;
            if(b.group === '') return -1;
            if(groupRank[a.group] !== groupRank[b.group]) return groupRank[a.group] - groupRank[b.group];
            return a.group.localeCompare(b.group, 'de');
        }

        if(rank(a.position) !== rank(b.position)) return rank(a.position) - rank(b.position);

        return a.articleNumber.localeCompare(b.articleNumber, 'de', { numeric : true });

    });

}

// Datensätze einer Zeile für die angegebenen Musterstufen
function tuepRowRecords(row, stages) {

    return row.list.filter(function(record) { return stages.includes(record.stage); });

}

// Zeilenmerkmale für die Filter und Kennzahlen, ausgewertet über die angegebenen Musterstufen
function tuepRowIsOverdue (row, stages) { return tuepRowRecords(row, stages).some(function(record) { return record.isOverdue; }); }
function tuepRowIsWarning (row, stages) { return !tuepRowIsOverdue(row, stages) && tuepRowRecords(row, stages).some(function(record) { return record.isWarning; }); }
function tuepRowHasConflict(row, stages) { return tuepRowRecords(row, stages).some(function(record) { return record.conflict !== null; }); }

// Kennzahlen im Kopf (über alle Musterstufen):
//  total     Zeilen (Artikel)
//  overdue   Zeilen mit mindestens einem roten Termin
//  warning   Zeilen mit gelbem, aber ohne roten Termin
//  released  Freigaben erteilt: erledigte von allen nötigen Freigaben (Datensätze mit REQUIRED)
//  conflicts Zeilen mit mindestens einem Gate-Konflikt
function tuepGetKpis(rows) {

    let kpis = { total : rows.length, overdue : 0, warning : 0, conflicts : 0, releasedDone : 0, releasedTotal : 0, releasedPercent : null };

    for(let row of rows) {

        if(tuepRowIsOverdue(row, config.stages))    kpis.overdue++;
        if(tuepRowIsWarning(row, config.stages))    kpis.warning++;
        if(tuepRowHasConflict(row, config.stages))  kpis.conflicts++;

        for(let record of row.list) {
            if(!record.required) continue;
            kpis.releasedTotal++;
            if(record.status.release.color === 'green') kpis.releasedDone++;
        }

    }

    if(kpis.releasedTotal > 0) kpis.releasedPercent = Math.round(100 * kpis.releasedDone / kpis.releasedTotal);

    return kpis;

}



// ---------------------------------------------------------------------------------------------------------------------------
//  AUSWAHL UND DETAILANSICHT (nur lesend)
// ---------------------------------------------------------------------------------------------------------------------------

function tuepGetRow(key) {

    for(let row of tuepRows) {
        if(row.key === key) return row;
    }

    return null;

}

// Zeile wählen. Die Musterstufe ist die angeklickte, sonst die erste nötige der angezeigten Stufen, sonst die erste vorhandene.
function tuepSelectRow(key, stage) {

    const row = tuepGetRow(key);

    if(row === null) return;

    let selected = (!isBlank(stage) && typeof row.stages[stage] !== 'undefined') ? stage : '';

    if(selected === '') {

        const shown = tuepRowRecords(row, tuepGetEffectiveStages()).filter(function(record) { return record.required; });

        selected = (shown.length > 0) ? shown[0].stage : row.list[0].stage;

    }

    tuepState.selectedKey   = key;
    tuepState.selectedStage = selected;

    $('#tuep-matrix tr.tuep-row').removeClass('tuep-row-selected').filter(function() {
        return $(this).attr('data-key') === key;
    }).addClass('tuep-row-selected');

    tuepRenderSide();

}

// Rechte Seite: Musterstufen der gewählten Zeile, darunter die Details der Position und des Artikels
function tuepRenderSide() {

    const elemStages  = $('#tuep-stages').empty();
    const elemDetails = $('#tuep-details').empty();
    const elemArticle = $('#tuep-article').empty();

    const row = tuepGetRow(tuepState.selectedKey);

    if(row === null) {
        tuepShowMessage(elemStages, tuepLabel('detailsHint'));
        return;
    }

    $('<div></div>').appendTo(elemStages).addClass('tuep-side-title').text(row.articleNumber + ' – ' + row.articleDescription);

    const elemChips = $('<div></div>').appendTo(elemStages).addClass('tuep-filter-row');

    for(let record of row.list) {

        const elemChip = $('<span></span>').appendTo(elemChips)
            .addClass('tuep-chip')
            .attr('data-stage', record.stage)
            .text(record.stage)
            .click(function() {
                tuepState.selectedStage = $(this).attr('data-stage');
                tuepRenderSide();
            });

        if(record.stage === tuepState.selectedStage) elemChip.addClass('tuep-chip-selected');

    }

    const record = row.stages[tuepState.selectedStage];

    insertDetails(record.link, tuepGetDetailsParams('tuep-details', tuepLabel('detailsPosition')));

    if(row.articleDmsId !== '') {
        insertDetails('/api/v3/workspaces/' + tuepWorkspaces.articles + '/items/' + row.articleDmsId, tuepGetDetailsParams('tuep-article', tuepLabel('detailsArticle')));
    }

}

// Einstellungen aus den Settings, dazu die festen Optionen: Stufe 1 schreibt nichts nach Fusion
// (kein Bearbeiten, keine Workflow-Aktionen, kein Klonen, keine Lesezeichen), alle Abschnitte ausgeklappt.
function tuepGetDetailsParams(id, headerLabel) {

    return Object.assign({}, config.panels.insertDetails, {
        id                : id,
        headerLabel       : headerLabel,
        editable          : false,
        workflowActions   : false,
        cloneable         : false,
        bookmark          : false,
        picklistShortcuts : false,
        afterCompletion   : function(panelId) { $('#' + panelId + '-content').find('.section.collapsed').click(); }
    });

}



// ---------------------------------------------------------------------------------------------------------------------------
//  EXPORT CSV: die gefilterte Matrix, Spalten wie angezeigt
//    Trennzeichen ;  Datum TT.MM.JJJJ  UTF-8 mit BOM (Excel erkennt die Umlaute)
// ---------------------------------------------------------------------------------------------------------------------------

function tuepExportCsv() {

    const csv  = tuepBuildCsv(tuepGetFilteredRows(), tuepGetEffectiveStages());
    const blob = new Blob([ csv ], { type : 'text/csv;charset=utf-8' });
    const name = tuepLabel('exportFile', { project : tuepProject.descriptor.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') });

    const elemLink = $('<a></a>').appendTo('body')
        .attr('href', URL.createObjectURL(blob))
        .attr('download', name)
        .addClass('hidden');

    elemLink[0].click();

    // Freigeben erst nach dem Start des Downloads, sonst brechen manche Browser ihn ab
    setTimeout(function() { URL.revokeObjectURL(elemLink.attr('href')); elemLink.remove(); }, 1000);

}

function tuepBuildCsv(rows, stages) {

    let lines   = [];
    let headers = [ 'columnGroup', 'columnPosition', 'columnArticle', 'columnDescription', 'columnChangeType', 'columnPartClass', 'columnSupplier', 'columnResponsible', 'columnCritical' ].map(function(key) { return tuepLabel(key); });

    for(let stage of stages) {
        for(let key of [ 'columnOrder', 'columnComponent', 'columnRelease', 'columnReleaseState' ]) {
            headers.push(stage + ' ' + tuepLabel(key));
        }
    }

    lines.push(headers.map(tuepCsvCell).join(';'));

    for(let row of rows) {

        let cells = [
            row.group,
            (row.position === null) ? '' : row.position,
            row.articleNumber,
            row.articleDescription,
            row.changeType,
            row.partClass,
            row.suppliers.join(', '),
            row.responsibles.join(', '),
            (row.critical) ? tuepLabel('yes') : tuepLabel('no')
        ];

        for(let stage of stages) {

            const record = row.stages[stage];

            if(typeof record === 'undefined' || !record.required) {
                cells.push('', '', '', '');
                continue;
            }

            for(let kind of [ 'order', 'component', 'release' ]) {
                cells.push(tuepFormatDate((record[kind].due !== null) ? record[kind].due : record[kind].done));
            }

            cells.push(record.releaseState);

        }

        lines.push(cells.map(tuepCsvCell).join(';'));

    }

    return '﻿' + lines.join('\r\n') + '\r\n';

}

// Zelle für CSV: in Anführungszeichen, wenn nötig; Text mit Formelzeichen am Anfang wird entschärft (Excel)
function tuepCsvCell(value) {

    let text = String(value);

    if(/^[=+\-@]/.test(text) && !/^[-+]?\d+([.,]\d+)?$/.test(text)) text = "'" + text;

    if(/[;"\r\n]/.test(text)) text = '"' + text.replace(/"/g, '""') + '"';

    return text;

}
