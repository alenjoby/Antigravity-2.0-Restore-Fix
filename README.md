# Antigravity Conversation History Restorer

A standalone, zero-dependency database repair utility for the Antigravity desktop application. 

This utility restores missing or disappeared conversation histories in the project sidebar folders resulting from sudden system crashes or laptop power-offs.

---

## How It Works

Antigravity uses a backend protobuf state file (`agyhub_summaries_proto.pb`) alongside SQLite databases (`state.vscdb`) to keep track of conversations in your sidebar folders. When a crash occurs, the backend sync file is often corrupted or wiped, causing the application to show **"No conversations yet"** in all project folders.

This script:
1. **Verifies running processes:** Checks if Antigravity is open and prompts you to close it so it doesn't overwrite your data.
2. **Detects paths dynamically:** Resolves user paths dynamically across Windows, macOS, and Linux.
3. **Restores database entries:** Re-maps conversations back to their active workspace folders and writes repaired protobuf/SQLite payloads.

---

## Usage Instructions

### Method 1: Double-Click the Standalone Binary (`.exe` / `.app`)
If you downloaded a compiled executable from the Releases tab:
1. **Close the Antigravity desktop application.**
2. Double-click the `restore_antigravity.exe` binary.
3. If the script detects the app is still running, it will prompt you to close it.
4. Once completed, read the success message and press **Enter** to close the window.
5. Reopen Antigravity.

---

### Method 2: Running the Node.js Script
To run the raw code directly (requires Node.js v22+ installed):
1. **Close the Antigravity desktop application.**
2. Open your terminal in the script's folder.
3. Run the script:
   ```bash
   node restore_antigravity.js
   ```
4. Reopen Antigravity.

---

## 💡 Troubleshooting & Tip (If sidebar folders still look empty)

Don't panic if folders in the sidebar do not immediately show the list of restored conversations!

1. Open **Conversation History** (the search menu for searching past conversations) inside the app.
2. You will see all of your restored conversations listed perfectly in there.
3. **Click on a conversation** in that history search list. Once opened, it will automatically link back and assign itself to its designated project folder in your sidebar!

---

## How to Package the Code as an Executable (For Developers)

If you want to package this script into a 1-click standalone executable using Vercel's `pkg`:
1. Install `pkg` globally:
   ```bash
   npm install -g pkg
   ```
2. Compile the executable for Windows:
   ```bash
   pkg restore_antigravity.js --targets node22-win-x64 --output restore_antigravity.exe
   ```
*(You can compile for macOS and Linux by targeting `node22-macos-x64` or `node22-linux-x64` respectively).*
