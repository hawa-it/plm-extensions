// TÜP Dashboard (Stufe 1, nur lesend): Termin-Überwachungs-Plan der TTM-Projekte.
// Die Daten kommen aus den bestehenden Workspaces: Projekt und Gates aus NPI Projects, die Zeilen der Matrix sind die Artikel,
// die im Feld «Projekt» die Projektnummer tragen. Das Soll jeder Musterstufe wird aus dem Gate-Datum berechnet (Gate minus Vorlauf).
// Alle IDs und Texte kommen aus config (settings.js, applications.tuep). Es gibt keinen Schreibzugriff auf Fusion.

let tuepWorkspaces = { projects : null, articles : null };
let tuepProject    = null;   // gewähltes Projekt: { dmsId, link, descriptor, number, state, gates }
let tuepRows       = [];     // eine Zeile je Artikel, mit dem Soll je Musterstufe
let tuepToday      = null;   // Stichtag (Mitternacht), einmal beim Laden gesetzt
let tuepState      = {};     // Auswahl und Filter der Projektansicht (tuepGetInitialState)


$(document).ready(function() {

    insertMenu();

    tuepWorkspaces.projects = config.workspaceIds.projects || common.workspaceIds.projects;
    tuepWorkspaces.articles = config.workspaceIds.articles || common.workspaceIds.items;

    getFeatureSettings('tuep', [], function() {

        if(isBlank(config.articleFieldIds.project)) {
            showStartupError({
                title        : tuepLabel('errorTitle'),
                details      : tuepLabel('errorNoProjectField'),
                instructions : tuepLabel('errorNoProjectFieldInstruction')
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

        return tuepLoadArticles(project);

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
        group          : '',
        lifecycle      : '',
        overdue        : false,
        search         : '',
        stagesVisible  : tuepGetDefaultStages(),
        selectedKey    : ''      // gewählte Matrixzeile (Artikel)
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

    const detail = tuepLabel('kpiGatesDetail', { done : kpis.gatesDone, total : kpis.gatesTotal });

    tuepAddTile(elemTiles, tuepLabel('kpiGates'), kpis.gatesDone, detail, '');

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

    // Zeile 2: Auswahlfilter, Schalter, Suche und Zähler
    const elemSelects = $('<div></div>').appendTo(elemFilters).addClass('tuep-filter-row');

    tuepAddFilterSelect(elemSelects, 'stage'    , 'filterStage'    , config.stages);
    tuepAddFilterSelect(elemSelects, 'group'    , 'filterGroup'    , tuepGetFilterValues('group'));
    tuepAddFilterSelect(elemSelects, 'lifecycle', 'filterLifecycle', tuepGetFilterValues('lifecycle'));

    tuepAddFilterSwitch(elemSelects, 'overdue', 'filterOverdue');

    $('<input></input>').appendTo(elemSelects)
        .addClass('tuep-filter-search')
        .attr('type', 'text')
        .attr('id', 'tuep-filter-search')
        .attr('placeholder', tuepLabel('filterSearch'))
        .on('input', function() {
            tuepState.search = $(this).val();
            tuepRefresh();
        });

    $('<span></span>').appendTo(elemSelects)
        .addClass('tuep-chip')
        .attr('id', 'tuep-filter-gate')
        .click(function() { tuepSetGateFilter(tuepState.gate); });

    $('<span></span>').appendTo(elemSelects)
        .addClass('tuep-chip')
        .attr('id', 'tuep-filter-reset')
        .text(tuepLabel('filterReset'))
        .click(function() { tuepResetFilters(); });

    $('<span></span>').appendTo(elemSelects)
        .addClass('tuep-filter-count')
        .attr('id', 'tuep-filter-count');

}

// Auswahlwerte aus den geladenen Zeilen, sortiert
function tuepGetFilterValues(property) {

    let values = [];

    for(let row of tuepRows) {
        if(!isBlank(row[property]) && !values.includes(row[property])) values.push(row[property]);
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

    return (tuepState.gate !== '' || tuepState.stage !== '' || tuepState.group !== '' || tuepState.lifecycle !== ''
        || tuepState.overdue || tuepState.search !== '');

}

// Alle Filter zurücksetzen. Die Auswahl der Musterstufen und die gewählte Zeile bleiben.
function tuepResetFilters() {

    for(let key of [ 'gate', 'stage', 'group', 'lifecycle', 'search' ]) tuepState[key] = '';

    tuepState.overdue = false;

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
//  «Soll überschritten» wird bei Gate- oder Stufenfilter nur in diesen Musterstufen ausgewertet, sonst über alle (wie die Kennzahlen im Kopf).
function tuepGetFilteredRows() {

    const stages     = tuepGetEffectiveStages();
    const overridden = (tuepState.gate !== '' || tuepState.stage !== '');
    const evaluated  = (overridden) ? stages : config.stages;
    const search     = tuepState.search.trim().toLowerCase();

    return tuepRows.filter(function(row) {

        if(tuepState.group     !== '' && row.group     !== tuepState.group)     return false;
        if(tuepState.lifecycle !== '' && row.lifecycle !== tuepState.lifecycle) return false;

        if(tuepState.overdue && !tuepRowIsOverdue(row, evaluated)) return false;

        if(search !== '') {
            if(!(row.articleNumber + ' ' + row.articleDescription).toLowerCase().includes(search)) return false;
        }

        return true;

    });

}

// Titel eines Soll-Termins: Stufe, Gate mit Vorlauf und was die Ampel bedeutet
function tuepGetTermTip(stage, term) {

    let lines = [ (isBlank(term.gateKey)) ? stage : stage + ' · ' + term.gateKey ];

    if(term.due !== null) {
        lines.push(tuepLabel('tipDue', { date : tuepFormatDate(term.due) }));
        lines.push(tuepLabel('tipLead', { gate : term.gateKey, gateDate : tuepFormatDate(term.gateDate), days : term.lead }));
    }

    switch(term.status.color) {

        case 'red':
            lines.push(tuepLabel('tipOverdue', { days : term.status.days }));
            break;

        case 'yellow':
        case 'open':
            lines.push((term.status.days === 0) ? tuepLabel('tipDueToday') : tuepLabel('tipDueIn', { days : term.status.days }));
            break;

        default:
            if(term.status.reason === 'reached') lines.push(tuepLabel('tipReached', { gate : term.gateKey, date : tuepFormatDate(term.status.date) }));
            else lines.push(tuepLabel('tipNoDate'));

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

    const fixedColumns = [ 'columnArticle', 'columnDescription', 'columnGroup', 'columnLifecycle' ];

    const elemTable = $('<table></table>').appendTo(elemMatrix).addClass('tuep-table');
    const elemHead  = $('<tr></tr>').appendTo($('<thead></thead>').appendTo(elemTable));

    for(let column of fixedColumns) {
        $('<th></th>').appendTo(elemHead).text(tuepLabel(column));
    }

    for(let stage of stages) {

        const gateKey = config.stageGate[stage];

        $('<th></th>').appendTo(elemHead)
            .addClass('tuep-stage-head')
            .text((isBlank(gateKey)) ? stage : stage + ' · ' + gateKey);

    }

    const elemBody = $('<tbody></tbody>').appendTo(elemTable);
    const columns  = fixedColumns.length + stages.length;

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
        .click(function() { tuepSelectRow($(this).attr('data-key')); });

    if(tuepState.selectedKey === row.key) elemRow.addClass('tuep-row-selected');

    const elemArticle = $('<td></td>').appendTo(elemRow);

    $('<span></span>').appendTo(elemArticle)
        .addClass('tuep-link')
        .attr('data-dmsid', row.articleDmsId)
        .text(row.articleNumber)
        .click(function(event) {
            event.stopPropagation();
            openItemByID(tuepWorkspaces.articles, $(this).attr('data-dmsid'));
        });

    $('<td></td>').appendTo(elemRow).text(row.articleDescription);
    $('<td></td>').appendTo(elemRow).text(row.group);
    $('<td></td>').appendTo(elemRow).text(row.lifecycle);

    for(let stage of stages) {

        const term = row.stages[stage];

        $('<td></td>').appendTo(elemRow)
            .addClass('tuep-term-' + term.status.color)
            .attr('data-stage', stage)
            .attr('title', tuepGetTermTip(stage, term))
            .text(tuepFormatDate(term.due));

    }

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

// Datum um eine Anzahl Kalendertage verschieben (negativ: zurück)
function tuepAddDays(date, days) {

    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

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

// Artikeldeskriptor in Artikel-Nr. und Bezeichnung trennen
function tuepSplitArticle(descriptor) {

    const separator = config.articleSeparator;
    const index     = (isBlank(separator)) ? -1 : descriptor.indexOf(separator);

    if(index < 0) return [descriptor, ''];

    return [descriptor.substring(0, index), descriptor.substring(index + separator.length)];

}

// Projektnummer aus dem Projektdeskriptor (projectNumberPattern), ohne Treffer der ganze Deskriptor
function tuepGetProjectNumber(descriptor) {

    let match = null;

    try {
        match = descriptor.match(new RegExp(config.projectNumberPattern));
    } catch(error) {
        console.log('!! tuep: projectNumberPattern ist kein gültiger regulärer Ausdruck.');
    }

    return (match === null) ? descriptor : match[0];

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
                    console.log('!! tuep: Abbruch nach ' + config.maxPages + ' Seiten, es können Artikel fehlen (settings: maxPages).');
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
                number     : tuepGetProjectNumber(response.data.title),
                state      : state,
                gates      : tuepGetGates(response.data.sections)
            });

        }).fail(reject);

    });

}

// Felder der Artikelabfrage: Deskriptor und die in den Settings eingetragenen Felder
function tuepGetArticleFields() {

    let result = [ 'DESCRIPTOR' ];

    for(let fieldId of Object.values(config.articleFieldIds)) {
        if(!isBlank(fieldId) && !result.includes(fieldId)) result.push(fieldId);
    }

    return result;

}

// Eine gefilterte Abfrage der Artikel mit der Projektnummer, mit Paging (keine Einzelabfragen je Artikel)
function tuepLoadArticles(project) {

    const filter = config.projectFilter;

    let value = project.number;

    if(filter.value === 'descriptor') value = project.descriptor;
    if(filter.value === 'dmsId'     ) value = project.dmsId;

    return tuepSearchAll({
        wsId   : tuepWorkspaces.articles,
        fields : tuepGetArticleFields(),
        sort   : [ 'DESCRIPTOR' ],
        filter : [{
            field      : config.articleFieldIds.project,
            type       : filter.type,
            comparator : filter.comparator,
            value      : value
        }]
    });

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
            date     : expected || planned,   // massgebend für das Soll: erwartet, sonst geplant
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
//  SOLL UND AMPEL JE MUSTERSTUFE
//    Soll = Gate-Datum (erwartet, sonst geplant) minus Vorlauf in Kalendertagen (settings: leadDays).
//    Es gibt noch keine Ist-Daten je Artikel und Stufe, die Ampel sagt deshalb nur, wo das Soll in der Zeit steht:
//    rot     Soll vor heute (das Gate ist noch nicht erreicht)
//    gelb    Soll innerhalb der Vorwarnfrist (warningDays Kalendertage, heute eingeschlossen)
//    open    Soll liegt später, keine Warnung
//    neutral das Gate ist erreicht (Ist-Datum) oder es gibt keinen Gate-Termin, damit kein Soll
// ---------------------------------------------------------------------------------------------------------------------------

// Vorlauf in Tagen für eine Musterstufe: Wert der Klasse des Artikels, sonst der Standard, sonst 0
function tuepGetLeadDays(leadClass, stage) {

    const byClass = config.leadDays.byClass;

    if(!isBlank(leadClass) && byClass.hasOwnProperty(leadClass) && byClass[leadClass].hasOwnProperty(stage)) return byClass[leadClass][stage];

    const standard = config.leadDays.default;

    return standard.hasOwnProperty(stage) ? standard[stage] : 0;

}

function tuepGetTermStatus(due, gate) {

    if(gate !== null && gate.actual !== null) return { color : 'neutral', reason : 'reached', date : gate.actual };

    if(due === null) return { color : 'neutral', reason : 'noDate' };

    const days = tuepDayDiff(tuepToday, due);

    if(days < 0                   ) return { color : 'red'   , days : -days };
    if(days <= config.warningDays ) return { color : 'yellow', days : days  };

    return { color : 'open', days : days };

}

// Soll einer Musterstufe für einen Artikel: { gateKey, gateDate, lead, due, status }
function tuepBuildTerm(leadClass, stage) {

    const gateKey = config.stageGate[stage];
    const gate    = tuepGetGate(gateKey);
    const lead    = tuepGetLeadDays(leadClass, stage);
    const due     = (gate !== null && gate.date !== null) ? tuepAddDays(gate.date, -lead) : null;

    return {
        gateKey  : gateKey,
        gateDate : (gate === null) ? null : gate.date,
        lead     : lead,
        due      : due,
        status   : tuepGetTermStatus(due, gate)
    };

}



// ---------------------------------------------------------------------------------------------------------------------------
//  ZEILEN UND KENNZAHLEN
// ---------------------------------------------------------------------------------------------------------------------------

// Zeilen der Artikelabfrage in Matrixzeilen (eine je Artikel) umwandeln und sortieren
function tuepSetData(searchRows) {

    const f = config.articleFieldIds;

    let rows = [];

    for(let searchRow of searchRows) {

        const descriptor = tuepFieldText(searchRow, 'DESCRIPTOR');
        const parts      = tuepSplitArticle(descriptor);
        const leadClass  = tuepFieldText(searchRow, f.leadClass);

        let row = {
            key                : String(searchRow.dmsId),
            articleDmsId       : String(searchRow.dmsId),
            articleNumber      : parts[0],
            articleDescription : parts[1],
            group              : tuepFieldText(searchRow, f.group),
            lifecycle          : tuepFieldText(searchRow, f.lifecycle),
            leadClass          : leadClass,
            stages             : {}
        };

        for(let stage of config.stages) row.stages[stage] = tuepBuildTerm(leadClass, stage);

        rows.push(row);

    }

    tuepRows = tuepSortRows(rows);

}

// Gruppen alphabetisch (ohne Gruppe zuletzt), innerhalb der Gruppe nach Artikel-Nr.
function tuepSortRows(rows) {

    return rows.slice().sort(function(a, b) {

        if(a.group !== b.group) {
            if(a.group === '') return 1;
            if(b.group === '') return -1;
            return a.group.localeCompare(b.group, 'de');
        }

        return a.articleNumber.localeCompare(b.articleNumber, 'de', { numeric : true });

    });

}

// Zeilenmerkmale für Filter und Kennzahlen, ausgewertet über die angegebenen Musterstufen
function tuepRowIsOverdue(row, stages) { return stages.some(function(stage) { return row.stages[stage].status.color === 'red'; }); }
function tuepRowIsWarning(row, stages) { return !tuepRowIsOverdue(row, stages) && stages.some(function(stage) { return row.stages[stage].status.color === 'yellow'; }); }

// Kennzahlen im Kopf (über alle Musterstufen):
//  total      Zeilen (Artikel)
//  overdue    Zeilen mit mindestens einem roten Soll
//  warning    Zeilen mit gelbem, aber ohne rotes Soll
//  gatesDone  Gates mit Ist-Datum, gatesTotal: Gates mit mindestens einem Termin
function tuepGetKpis(rows) {

    let kpis = { total : rows.length, overdue : 0, warning : 0, gatesDone : 0, gatesTotal : 0 };

    for(let row of rows) {

        if(tuepRowIsOverdue(row, config.stages)) kpis.overdue++;
        if(tuepRowIsWarning(row, config.stages)) kpis.warning++;

    }

    for(let gate of tuepProject.gates) {

        if(!gate.isPlanned) continue;

        kpis.gatesTotal++;

        if(gate.actual !== null) kpis.gatesDone++;

    }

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

function tuepSelectRow(key) {

    if(tuepGetRow(key) === null) return;

    tuepState.selectedKey = key;

    $('#tuep-matrix tr.tuep-row').removeClass('tuep-row-selected').filter(function() {
        return $(this).attr('data-key') === key;
    }).addClass('tuep-row-selected');

    tuepRenderSide();

}

// Rechte Seite: das Soll der gewählten Zeile je Musterstufe, darunter die Details des Artikels
function tuepRenderSide() {

    const elemStages  = $('#tuep-stages').empty();
    const elemArticle = $('#tuep-article').empty();

    const row = tuepGetRow(tuepState.selectedKey);

    if(row === null) {
        tuepShowMessage(elemStages, tuepLabel('detailsHint'));
        return;
    }

    $('<div></div>').appendTo(elemStages).addClass('tuep-side-title').text(row.articleNumber + ' – ' + row.articleDescription);

    const elemTable = $('<table></table>').appendTo(elemStages).addClass('tuep-side-stages');

    for(let stage of config.stages) {

        const term = row.stages[stage];

        const elemLine = $('<tr></tr>').appendTo(elemTable);

        $('<td></td>').appendTo(elemLine).text((isBlank(term.gateKey)) ? stage : stage + ' · ' + term.gateKey);
        $('<td></td>').appendTo(elemLine)
            .addClass('tuep-term-' + term.status.color)
            .attr('title', tuepGetTermTip(stage, term))
            .text(tuepFormatDate(term.due));

    }

    insertDetails('/api/v3/workspaces/' + tuepWorkspaces.articles + '/items/' + row.articleDmsId, tuepGetDetailsParams('tuep-article', tuepLabel('detailsArticle')));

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
    let headers = [ 'columnArticle', 'columnDescription', 'columnGroup', 'columnLifecycle' ].map(function(key) { return tuepLabel(key); });

    for(let stage of stages) {

        const gateKey = config.stageGate[stage];

        headers.push((isBlank(gateKey)) ? stage : stage + ' · ' + gateKey);

    }

    lines.push(headers.map(tuepCsvCell).join(';'));

    for(let row of rows) {

        let cells = [ row.articleNumber, row.articleDescription, row.group, row.lifecycle ];

        for(let stage of stages) cells.push(tuepFormatDate(row.stages[stage].due));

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
