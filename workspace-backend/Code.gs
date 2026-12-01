const RECORD_COLUMNS_ = ["collection", "id", "revision", "deleted", "file", "attachments", "request"];
const COLLECTIONS_ = ["profiles", "stamps", "works", "logs"];
const ID_PATTERN_ = /^[a-z0-9-]{1,129}$/i;
const MAX_BATCH_ = 12 * 1024 * 1024;

// The Execution API calls only this public function. Every operation runs with the caller’s Workspace permissions.
function workspaceRequest(operation, args) {
  const email = Session.getActiveUser().getEmail().trim().toLowerCase();
  const props = PropertiesService.getScriptProperties();
  const domain = (props.getProperty("WORKSPACE_DOMAIN") || "").trim().toLowerCase();
  if (!domain || !email.endsWith("@" + domain)) throw new Error("ACCESS_DENIED");
  const folderId = props.getProperty("DATA_FOLDER_ID");
  const spreadsheetId = props.getProperty("SPREADSHEET_ID");
  if (!folderId || !spreadsheetId) throw new Error("WORKSPACE_SETUP");
  const book = SpreadsheetApp.openById(spreadsheetId);
  const folder = Drive.Files.get(folderId, {supportsAllDrives: true, fields: "driveId,mimeType"});
  const spreadsheet = Drive.Files.get(spreadsheetId, {supportsAllDrives: true, fields: "driveId"});
  if (!folder.driveId || folder.driveId !== spreadsheet.driveId ||
      folder.mimeType !== "application/vnd.google-apps.folder") throw new Error("WORKSPACE_SETUP");

  const sheet = recordsSheet_(book);
  if (operation === "list") return readRows_(sheet).filter(row => row[0]).map(metadata_);
  if (operation === "read") {
    checkKey_(args.key, args.id);
    const row = readRows_(sheet).find(entry => entry[0] === args.key && entry[1] === args.id);
    if (!row || row[3] || row[2] !== args.revision) throw new Error("RECORD_CONFLICT");
    return readRecord_(row, folderId);
  }
  if (operation === "write") {
    return writeRecords_(sheet, folderId, args);
  }
  throw new Error("INVALID_OPERATION");
}

function recordsSheet_(book) {
  let sheet = book.getSheetByName("NunbitRecords");
  if (!sheet || !sheet.getLastRow()) {
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      sheet = book.getSheetByName("NunbitRecords") || book.insertSheet("NunbitRecords");
      if (!sheet.getLastRow()) {
        sheet.getRange(1, 1, 1, RECORD_COLUMNS_.length).setValues([RECORD_COLUMNS_]);
        SpreadsheetApp.flush();
      }
    } finally {
      lock.releaseLock();
    }
  }
  const header = sheet.getRange(1, 1, 1, RECORD_COLUMNS_.length).getValues()[0];
  if (JSON.stringify(header) !== JSON.stringify(RECORD_COLUMNS_)) throw new Error("WORKSPACE_SETUP");
  return sheet;
}

function checkKey_(key, id) {
  if (!COLLECTIONS_.includes(key) || typeof id !== "string" || !ID_PATTERN_.test(id)) throw new Error("INVALID_RECORD");
}

function readRows_(sheet) {
  const count = sheet.getLastRow() - 1;
  return count > 0 ? sheet.getRange(2, 1, count, RECORD_COLUMNS_.length).getValues() : [];
}

function metadata_(row) {
  return {key: row[0], id: row[1], revision: row[2], deleted: row[3] === true};
}

function privateFile_(id, folderId) {
  const file = Drive.Files.get(id, {supportsAllDrives: true, fields: "id,parents,trashed"});
  if (file.trashed || !file.parents || !file.parents.includes(folderId)) throw new Error("INVALID_FILE");
  return DriveApp.getFileById(id).getBlob();
}

function readRecord_(row, folderId) {
  const attachments = JSON.parse(row[5]);
  return JSON.parse(privateFile_(row[4], folderId).getDataAsString("UTF-8"), (_, value) => {
    if (!value || typeof value !== "object" || !Number.isInteger(value.nunbitPngIndex)) return value;
    const id = attachments[value.nunbitPngIndex];
    if (!id) throw new Error("INVALID_FILE");
    return "data:image/png;base64," + Utilities.base64Encode(privateFile_(id, folderId).getBytes());
  });
}

function createFile_(folderId, name, blob, staged) {
  const file = Drive.Files.create({name, parents: [folderId]}, blob, {supportsAllDrives: true, fields: "id"});
  staged.push(file.id);
  return file.id;
}

function saveRecord_(folderId, value, staged) {
  const attachments = [];
  const json = JSON.stringify(value, (_, entry) => {
    if (typeof entry !== "string" || !/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(entry)) return entry;
    const bytes = Utilities.base64Decode(entry.slice(entry.indexOf(",") + 1));
    const index = attachments.length;
    attachments.push(createFile_(folderId, Utilities.getUuid() + ".png", Utilities.newBlob(bytes, "image/png"), staged));
    return {nunbitPngIndex: index};
  });
  const file = createFile_(folderId, Utilities.getUuid() + ".json", Utilities.newBlob(json, "application/json"), staged);
  return [file, JSON.stringify(attachments)];
}

function trashFiles_(ids, folderId) {
  for (const id of ids) {
    if (!id) continue;
    try {
      const file = Drive.Files.get(id, {supportsAllDrives: true, fields: "parents,trashed"});
      if (!file.trashed && file.parents?.includes(folderId)) {
        Drive.Files.update({trashed: true}, id, null, {supportsAllDrives: true});
      }
    }
    catch (_) { /* References were already removed. Workspace retention may keep the file. */ }
  }
}

function writeRecords_(sheet, folderId, args) {
  const changes = args.changes;
  if (typeof args.request !== "string" || !ID_PATTERN_.test(args.request) ||
      !Array.isArray(changes) || changes.length < 1 || changes.length > 25 ||
      JSON.stringify(changes).length > MAX_BATCH_) throw new Error("INVALID_BATCH");
  const seen = new Set();
  for (const item of changes) {
    checkKey_(item.key, item.id);
    const key = item.key + ":" + item.id;
    if (seen.has(key) || !Number.isSafeInteger(item.revision) || item.revision < 0 ||
        (!item.remove && (!item.value || item.value.id !== item.id))) throw new Error("INVALID_RECORD");
    seen.add(key);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  const staged = [];
  const obsolete = [];
  let sheetWriteAttempted = false;
  try {
    const rows = readRows_(sheet);
    const indexes = new Map(rows.map((row, i) => [row[0] + ":" + row[1], i]));
    const prior = changes.map(item => rows[indexes.get(item.key + ":" + item.id)]);
    if (prior.every(row => row && row[6] === args.request)) return prior.map(metadata_);
    for (const [i, item] of changes.entries()) {
      if ((prior[i]?.[2] || 0) !== item.revision || prior[i]?.[3]) throw new Error("RECORD_CONFLICT");
    }
    const next = changes.map((item, i) => {
      const previous = prior[i];
      if (previous) obsolete.push(previous[4], ...JSON.parse(previous[5]));
      const [file, attachments] = item.remove ? ["", "[]"] : saveRecord_(folderId, item.value, staged);
      return [item.key, item.id, item.revision + 1, item.remove === true, file, attachments, args.request];
    });
    for (const row of next) {
      const i = indexes.get(row[0] + ":" + row[1]);
      if (i === undefined) rows.push(row);
      else rows[i] = row;
    }
    const needed = rows.length + 1 - sheet.getMaxRows();
    if (needed > 0) sheet.insertRowsAfter(sheet.getMaxRows(), needed);
    sheetWriteAttempted = true;
    sheet.getRange(2, 1, rows.length, RECORD_COLUMNS_.length).setValues(rows);
    SpreadsheetApp.flush();
    trashFiles_(obsolete, folderId);
    return next.map(metadata_);
  } catch (error) {
    if (!sheetWriteAttempted) trashFiles_(staged, folderId);
    throw error;
  } finally {
    lock.releaseLock();
  }
}
