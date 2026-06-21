const fs = require('fs');
const path = require('path');
const os = require('os');
const child_process = require('child_process');

// Note: node:sqlite is available in Node.js 22+.
// If running on older Node versions, users can install 'better-sqlite3' or use this script with Node 22+.
const { DatabaseSync } = require('node:sqlite');

console.log("=============================================");
console.log("   Antigravity Conversation History Restorer  ");
console.log("=============================================\n");

function exitGracefully(code = 0) {
  console.log("\nPress Enter to exit...");
  process.stdin.resume();
  process.stdin.on('data', () => {
    process.exit(code);
  });
}

// 1. Ensure Antigravity desktop app is closed before proceeding
function ensureAppClosed() {
  let isRunning = true;
  while (isRunning) {
    try {
      if (process.platform === 'win32') {
        const out = child_process.execSync('tasklist /FI "IMAGENAME eq Antigravity.exe" /NH').toString();
        isRunning = out.includes('Antigravity.exe');
      } else {
        const out = child_process.execSync('pgrep -f -i antigravity', { stdio: ['pipe', 'pipe', 'ignore'] }).toString();
        isRunning = out.trim().length > 0;
      }
    } catch (e) {
      isRunning = false; // Fallback if lookup tools are unavailable
    }

    if (isRunning) {
      console.log("[WARNING] Antigravity desktop application is currently running!");
      console.log("To prevent the app from overwriting our database repairs, you must close it first.");
      console.log("\nPlease close Antigravity completely, then press Enter here to verify and continue...");
      const buf = Buffer.alloc(1);
      try {
        fs.readSync(0, buf, 0, 1);
      } catch (err) {
        break; // If stdin reading isn't supported, break loop and proceed
      }
    }
  }
  console.log("[SUCCESS] Verified Antigravity app is closed. Proceeding...\n");
}

ensureAppClosed();

// 2. Resolve AppData and Gemini home directories dynamically across platforms
function getAppDataDir() {
  const home = os.homedir();
  let baseDir = '';
  switch (process.platform) {
    case 'win32':
      baseDir = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      break;
    case 'darwin':
      baseDir = path.join(home, 'Library', 'Application Support');
      break;
    default:
      baseDir = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
      break;
  }
  
  // Antigravity folder can be capitalized or lowercase
  const pathsToTry = [
    path.join(baseDir, 'Antigravity'),
    path.join(baseDir, 'antigravity')
  ];
  for (const p of pathsToTry) {
    if (fs.existsSync(p)) return p;
  }
  return pathsToTry[0]; // Default fallback
}

const appDataRoot = getAppDataDir();
const geminiRoot = path.join(os.homedir(), '.gemini', 'antigravity');

const globalDbPath = path.join(appDataRoot, 'User', 'globalStorage', 'state.vscdb');
const globalDbBackupPath = path.join(appDataRoot, 'User', 'globalStorage', 'state.vscdb.backup');
const workspaceStorageDir = path.join(appDataRoot, 'User', 'workspaceStorage');
const agyhubProtoPath = path.join(geminiRoot, 'agyhub_summaries_proto.pb');
const conversationsDir = path.join(geminiRoot, 'conversations');
const brainDir = path.join(geminiRoot, 'brain');

console.log("Detected Paths:");
console.log(`- App Data Root:  ${appDataRoot}`);
console.log(`- Gemini Root:    ${geminiRoot}`);
console.log(`- Global DB:      ${globalDbPath}\n`);

// Safety Check: Verify paths exist
if (!fs.existsSync(globalDbPath)) {
  console.error(`[ERROR] Global database not found at: ${globalDbPath}`);
  console.error("Please make sure Antigravity is installed and you are running this script on the correct machine.");
  exitGracefully(1);
  return;
}

if (!fs.existsSync(conversationsDir)) {
  console.error(`[ERROR] Conversations directory not found at: ${conversationsDir}`);
  console.error("No conversation files found to recover.");
  exitGracefully(1);
  return;
}

// 3. Protobuf Helpers (Variable-length quantity encoders/decoders)
function readVarint(buffer, offset) {
  let result = 0;
  let shift = 0;
  let idx = offset;
  while (idx < buffer.length) {
    const byte = buffer[idx++];
    result |= (byte & 0x7f) << shift;
    shift += 7;
    if ((byte & 0x80) === 0) {
      break;
    }
  }
  return { value: result, length: idx - offset };
}

function decodeProto(buffer, start, end) {
  let idx = start;
  const fields = [];
  while (idx < end) {
    if (idx >= buffer.length) break;
    const { value: tag, length: tagLen } = readVarint(buffer, idx);
    idx += tagLen;
    const wireType = tag & 0x07;
    const fieldNum = tag >> 3;

    if (idx >= end) break;

    if (wireType === 0) {
      const { value, length } = readVarint(buffer, idx);
      fields.push({ fieldNum, type: 'varint', value });
      idx += length;
    } else if (wireType === 1) {
      idx += 8;
    } else if (wireType === 2) {
      const { value: len, length: lenLen } = readVarint(buffer, idx);
      idx += lenLen;
      const valBuf = buffer.subarray(idx, idx + len);
      fields.push({ fieldNum, type: 'bytes', value: valBuf });
      idx += len;
    } else if (wireType === 5) {
      idx += 4;
    } else {
      break;
    }
  }
  return fields;
}

function writeVarint(value) {
  const bytes = [];
  let val = value;
  while (val >= 0x80) {
    bytes.push((val & 0x7f) | 0x80);
    val = val >>> 7;
  }
  bytes.push(val & 0x7f);
  return Buffer.from(bytes);
}

function encodeField(fieldNum, type, value) {
  if (type === 'varint') {
    const key = writeVarint((fieldNum << 3) | 0);
    const val = writeVarint(value);
    return Buffer.concat([key, val]);
  } else if (type === 'bytes') {
    const key = writeVarint((fieldNum << 3) | 2);
    const valBuf = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const len = writeVarint(valBuf.length);
    return Buffer.concat([key, len, valBuf]);
  }
  throw new Error("Unsupported type: " + type);
}

function normalizeUriToPath(uri) {
  try {
    let decoded = decodeURIComponent(uri).toLowerCase();
    decoded = decoded.replace('file:///', '').replace('file://', '').replace(/\\/g, '/');
    decoded = decoded.replace(/\/+/g, '/');
    return decoded;
  } catch (e) {
    return uri.toLowerCase().replace('file:///', '').replace('file://', '').replace(/\\/g, '/').replace(/\/+/g, '/');
  }
}

// 4. Load active sidebar workspaces
const sidebarWorkspaceURIs = new Set();
try {
  const globalDb = new DatabaseSync(globalDbPath);
  const row = globalDb.prepare("SELECT value FROM ItemTable WHERE key = 'antigravityUnifiedStateSync.sidebarWorkspaces'").get();
  if (row && row.value) {
    const buf = Buffer.from(row.value, 'base64');
    const fields = decodeProto(buf, 0, buf.length);
    for (const f of fields) {
      if (f.fieldNum === 1) {
        try {
          const nested = decodeProto(f.value, 0, f.value.length);
          const uri = nested.find(x => x.fieldNum === 1)?.value.toString('utf8');
          if (uri) {
            sidebarWorkspaceURIs.add(decodeURIComponent(uri));
          }
        } catch(e) {}
      }
    }
  }
} catch (e) {
  console.error("Error decoding sidebar workspaces:", e.message);
}
console.log(`Loaded ${sidebarWorkspaceURIs.size} active sidebar project folders.`);

// 5. Load matching workspaces in workspaceStorage
const workspaces = [];
if (fs.existsSync(workspaceStorageDir)) {
  const workspaceDirs = fs.readdirSync(workspaceStorageDir);
  for (const dir of workspaceDirs) {
    const wsJsonPath = path.join(workspaceStorageDir, dir, 'workspace.json');
    if (fs.existsSync(wsJsonPath)) {
      try {
        const content = JSON.parse(fs.readFileSync(wsJsonPath, 'utf8'));
        const folderUri = content.folder || content.workspace || '';
        if (folderUri) {
          const normalizedFolderUri = decodeURIComponent(folderUri);
          let inSidebar = false;
          for (const sbUri of sidebarWorkspaceURIs) {
            if (normalizeUriToPath(sbUri) === normalizeUriToPath(normalizedFolderUri)) {
              inSidebar = true;
              break;
            }
          }

          if (inSidebar) {
            workspaces.push({
              id: dir,
              uri: folderUri,
              localPath: normalizeUriToPath(folderUri)
            });
          }
        }
      } catch (e) {}
    }
  }
}
workspaces.sort((a, b) => b.localPath.length - a.localPath.length);
console.log(`Found ${workspaces.length} active workspaces in workspaceStorage.`);

const personalProjectsWorkspace = workspaces.find(w => w.localPath.endsWith('/personal projects') || w.uri.endsWith('/Personal%20Projects') || w.uri.endsWith('/Personal%2520Projects'));
const fallbackWorkspaceId = personalProjectsWorkspace ? personalProjectsWorkspace.id : (workspaces.length > 0 ? workspaces[0].id : '');
const fallbackWorkspace = workspaces.find(w => w.id === fallbackWorkspaceId);
console.log(`Fallback workspace: ${fallbackWorkspaceId || 'None'} (${fallbackWorkspace ? fallbackWorkspace.uri : 'None'})\n`);

// 6. Gather summaries from SQLite trajectorySummaries and agyhub_summaries_proto.pb
const allSummaries = new Map(); // id -> { id, metaProtoFields }

function checkConvoExists(id) {
  return fs.existsSync(path.join(conversationsDir, `${id}.db`)) || fs.existsSync(path.join(conversationsDir, `${id}.pb`));
}

// 6a. Read agyhub_summaries_proto.pb
if (fs.existsSync(agyhubProtoPath)) {
  try {
    const buf = fs.readFileSync(agyhubProtoPath);
    const repeatedFields = decodeProto(buf, 0, buf.length);
    for (const elem of repeatedFields) {
      const sub = decodeProto(elem.value, 0, elem.value.length);
      const idField = sub.find(x => x.fieldNum === 1);
      const metaField = sub.find(x => x.fieldNum === 2);
      if (idField && metaField) {
        const id = idField.value.toString('utf8');
        if (checkConvoExists(id)) {
          const metaFields = decodeProto(metaField.value, 0, metaField.value.length);
          allSummaries.set(id, {
            id,
            metaProtoFields: metaFields
          });
        }
      }
    }
  } catch(e) {
    console.error("Error reading agyhub_summaries_proto.pb:", e.message);
  }
}

// 6b. Read SQLite global database trajectorySummaries key
try {
  const db = new DatabaseSync(globalDbPath);
  const row = db.prepare("SELECT value FROM ItemTable WHERE key = 'antigravityUnifiedStateSync.trajectorySummaries'").get();
  if (row && row.value) {
    const buf = Buffer.from(row.value, 'base64');
    const repeatedFields = decodeProto(buf, 0, buf.length);
    for (const elem of repeatedFields) {
      const sub = decodeProto(elem.value, 0, elem.value.length);
      const idField = sub.find(x => x.fieldNum === 1);
      const metaField = sub.find(x => x.fieldNum === 2);
      if (idField && metaField) {
        const id = idField.value.toString('utf8');
        if (checkConvoExists(id) && !allSummaries.has(id)) {
          const metaFields = decodeProto(metaField.value, 0, metaField.value.length);
          const subValueField = metaFields.find(x => x.fieldNum === 1);
          if (subValueField) {
            const b64Str = subValueField.value.toString('utf8');
            const innerBuf = Buffer.from(b64Str, 'base64');
            const innerFields = decodeProto(innerBuf, 0, innerBuf.length);
            allSummaries.set(id, {
              id,
              metaProtoFields: innerFields
            });
          }
        }
      }
    }
  }
} catch(e) {
  console.error("Error reading trajectorySummaries from global SQLite:", e.message);
}

console.log(`Total conversations ready for recovery: ${allSummaries.size}`);
if (allSummaries.size === 0) {
  console.log("No conversations found to restore. Exiting.");
  exitGracefully(0);
  return;
}

// 7. Map and rebuild payloads
const processedTrajectories = [];
const mappedConversations = {};

for (const [id, s] of allSummaries.entries()) {
  const dbFile = path.join(conversationsDir, `${id}.db`);
  const pbFile = path.join(conversationsDir, `${id}.pb`);
  const fileToStat = fs.existsSync(dbFile) ? dbFile : pbFile;
  const stat = fs.statSync(fileToStat);
  const lastMessageDate = Math.round(stat.mtimeMs);

  let matchedWorkspace = null;
  let projectUri = '';

  // Extract existing project Uri
  const projectPathField = s.metaProtoFields.find(x => x.fieldNum === 9);
  if (projectPathField) {
    const pathFields = decodeProto(projectPathField.value, 0, projectPathField.value.length);
    const uriField = pathFields.find(x => x.fieldNum === 1);
    if (uriField) {
      projectUri = uriField.value.toString('utf8');
    }
  }

  if (projectUri) {
    const normalisedUri = normalizeUriToPath(projectUri);
    matchedWorkspace = workspaces.find(w => normalisedUri.includes(w.localPath) || normalisedUri === w.localPath);
  }

  // Scan transcript for workspace folder references if projectUri not found
  if (!matchedWorkspace) {
    const transJsonl = path.join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
    const transFull = path.join(brainDir, id, '.system_generated', 'logs', 'transcript_full.jsonl');
    const transToRead = fs.existsSync(transJsonl) ? transJsonl : (fs.existsSync(transFull) ? transFull : '');
    if (transToRead) {
      try {
        const content = fs.readFileSync(transToRead, 'utf8');
        const matches = content.match(/[a-zA-Z]:\\\\[a-zA-Z0-9_\-\s\\%\.]+/g) || 
                        content.match(/[a-zA-Z]:\/[a-zA-Z0-9_\-\s\/%\.]+/g) ||
                        content.match(/file:\/\/\/[a-zA-Z0-9_\-\s\/%\.]+/g);
        if (matches) {
          for (const m of matches) {
            let cleaned = normalizeUriToPath(m);
            const ws = workspaces.find(w => cleaned.startsWith(w.localPath));
            if (ws) {
              matchedWorkspace = ws;
              break;
            }
          }
        }
      } catch(e) {}
    }
  }

  // Fallback
  if (!matchedWorkspace && fallbackWorkspaceId) {
    matchedWorkspace = workspaces.find(w => w.id === fallbackWorkspaceId);
  }

  const targetUri = matchedWorkspace ? matchedWorkspace.uri : (fallbackWorkspace ? fallbackWorkspace.uri : '');
  
  // Re-encode metadata with preservation of extra fields (like branch names)
  const newInnerFieldsBufs = [];
  let field9Encoded = false;
  let title = '';

  for (const mf of s.metaProtoFields) {
    if (mf.fieldNum === 1) {
      title = mf.value.toString('utf8');
    }
    if (mf.fieldNum === 9 && targetUri) {
      const pathFields = decodeProto(mf.value, 0, mf.value.length);
      const pathBufs = [];
      for (const pf of pathFields) {
        if (pf.fieldNum === 1 || pf.fieldNum === 2) {
          pathBufs.push(encodeField(pf.fieldNum, 'bytes', targetUri));
        } else {
          pathBufs.push(encodeField(pf.fieldNum, pf.type, pf.value));
        }
      }
      if (!pathFields.some(x => x.fieldNum === 1)) {
        pathBufs.push(encodeField(1, 'bytes', targetUri));
      }
      if (!pathFields.some(x => x.fieldNum === 2)) {
        pathBufs.push(encodeField(2, 'bytes', targetUri));
      }
      newInnerFieldsBufs.push(encodeField(9, 'bytes', Buffer.concat(pathBufs)));
      field9Encoded = true;
    } else {
      newInnerFieldsBufs.push(encodeField(mf.fieldNum, mf.type, mf.value));
    }
  }

  if (!field9Encoded && targetUri) {
    const pathBufs = [
      encodeField(1, 'bytes', targetUri),
      encodeField(2, 'bytes', targetUri)
    ];
    newInnerFieldsBufs.push(encodeField(9, 'bytes', Buffer.concat(pathBufs)));
  }

  const innerBuf = Buffer.concat(newInnerFieldsBufs);

  // Format for agyhub_summaries_proto.pb
  const pbSubfields = [
    encodeField(1, 'bytes', id),
    encodeField(2, 'bytes', innerBuf)
  ];
  const pbElementBuf = encodeField(1, 'bytes', Buffer.concat(pbSubfields));

  // Format for SQLite global state (base64)
  const sqliteMetaBuf = encodeField(1, 'bytes', innerBuf.toString('base64'));
  const sqliteSubfields = [
    encodeField(1, 'bytes', id),
    encodeField(2, 'bytes', sqliteMetaBuf)
  ];
  const sqliteElementBuf = encodeField(1, 'bytes', Buffer.concat(sqliteSubfields));

  processedTrajectories.push({
    id,
    title: title || `Conversation (${new Date(lastMessageDate).toLocaleDateString()})`,
    lastMessageDate,
    pbElementBuf,
    sqliteElementBuf
  });

  if (matchedWorkspace) {
    const wsId = matchedWorkspace.id;
    if (!mappedConversations[wsId]) {
      mappedConversations[wsId] = [];
    }
    mappedConversations[wsId].push({
      sessionId: id,
      title: title || `Conversation (${new Date(lastMessageDate).toLocaleDateString()})`,
      lastMessageDate,
      isImported: false,
      initialLocation: 'panel',
      isEmpty: false
    });
  }
}

// 8. Write changes
const finalAgyhubBuf = Buffer.concat(processedTrajectories.map(x => x.pbElementBuf));
const finalSqliteBuf = Buffer.concat(processedTrajectories.map(x => x.sqliteElementBuf));
const finalSqliteBase64 = finalSqliteBuf.toString('base64');

console.log("Writing Updates...");

// Backup and write agyhub_summaries_proto.pb
try {
  if (fs.existsSync(agyhubProtoPath)) {
    fs.copyFileSync(agyhubProtoPath, agyhubProtoPath + '.bak');
  }
  fs.writeFileSync(agyhubProtoPath, finalAgyhubBuf);
  console.log(`- Updated agyhub_summaries_proto.pb`);
} catch(e) {
  console.error(`- Failed to update agyhub_summaries_proto.pb:`, e.message);
}

// Backup and update global SQLite database files
const globalDbs = [globalDbPath, globalDbBackupPath];
for (const dbPath of globalDbs) {
  if (fs.existsSync(dbPath)) {
    try {
      fs.copyFileSync(dbPath, dbPath + '.bak');
      const db = new DatabaseSync(dbPath);
      const stmt = db.prepare("INSERT OR REPLACE INTO ItemTable (key, value) VALUES ('antigravityUnifiedStateSync.trajectorySummaries', ?)");
      stmt.run(finalSqliteBase64);
      console.log(`- Updated global storage: ${path.basename(dbPath)}`);
    } catch(e) {
      console.error(`- Failed to update global storage (${path.basename(dbPath)}):`, e.message);
    }
  }
}

// Rebuild workspace chat indexes
for (const wsId of Object.keys(mappedConversations)) {
  const wsDbPaths = [
    path.join(workspaceStorageDir, wsId, 'state.vscdb'),
    path.join(workspaceStorageDir, wsId, 'state.vscdb.backup')
  ];

  const entriesObj = {};
  for (const entry of mappedConversations[wsId]) {
    entriesObj[entry.sessionId] = entry;
  }

  const jsonValue = JSON.stringify({
    version: 1,
    entries: entriesObj
  });

  for (const dbPath of wsDbPaths) {
    if (fs.existsSync(dbPath)) {
      try {
        const db = new DatabaseSync(dbPath);
        const stmt = db.prepare("INSERT OR REPLACE INTO ItemTable (key, value) VALUES ('chat.ChatSessionStore.index', ?)");
        stmt.run(jsonValue);
      } catch(e) {}
    }
  }
}
console.log("- Re-indexed individual workspace databases.");

console.log("\n=============================================");
console.log("   Restoration completed successfully!       ");
console.log("=============================================");
console.log("\n[TIP] Don't panic if folders still look empty!");
console.log("If your sidebar project folders do not show the list of conversations right away:");
console.log("1. Open 'Conversation History' (past chats search) inside the app.");
console.log("2. All your conversations will be visible there.");
console.log("3. Simply click on a conversation, and it will assign back to its folder in the sidebar!");

exitGracefully(0);
