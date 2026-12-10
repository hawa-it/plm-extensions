// TÜP Dashboard (Stufe 1, nur lesend): Termin-Überwachungs-Plan der TTM-Projekte.
// Alle IDs und Texte kommen aus config (settings.js, applications.tuep). Es gibt keinen Schreibzugriff auf Fusion.

let tuepWorkspaces = { projects : null, positions : null, articles : null };
let tuepProject    = null;   // gewähltes Projekt: { dmsId, link, descriptor, state, gates }
let tuepRecords    = [];     // eine Zeile je Projekt, Artikel und Musterstufe (aufbereitet)
let tuepRows       = [];     // eine Zeile je Artikel (Pivot über die Musterstufen)
let tuepToday      = null;   // Stichtag (Mitternacht), einmal beim Laden gesetzt
let tuepState      = { gate : '' };   // Auswahl und Filter der Projektansicht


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

    tuepState.gate = '';

    tuepRenderHead();
    tuepRefresh();

}

// Alles neu zeichnen, was von den Filtern abhängt
function tuepRefresh() {

    tuepRenderGates();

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

    tuepRefresh();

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
