// TÜP Dashboard (Stufe 1, nur lesend): Termin-Überwachungs-Plan der TTM-Projekte.
// Alle IDs und Texte kommen aus config (settings.js, applications.tuep). Es gibt keinen Schreibzugriff auf Fusion.

let tuepWorkspaces = { projects : null, positions : null, articles : null };
let tuepProject    = null;   // gewähltes Projekt: { dmsId, link, descriptor, state, gates }
let tuepRecords    = [];     // eine Zeile je Projekt, Artikel und Musterstufe (aufbereitet)
let tuepRows       = [];     // eine Zeile je Artikel (Pivot über die Musterstufen)
let tuepToday      = null;   // Stichtag (Mitternacht), einmal beim Laden gesetzt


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

    // Wird in den folgenden Schritten um die Oberfläche ergänzt.
    if(!isBlank(urlParameters.dmsId)) {
        tuepLoadProject(urlParameters.dmsId).then(function(project) {
            tuepProject = project;
            return tuepLoadPositions(project);
        }).then(function(rows) {
            tuepSetData(rows);
        }).catch(function(error) {
            console.log(error);
        });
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
