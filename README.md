# 🔄 Antigravity Conversation History Restorer

[![Status](https://img.shields.io/badge/Status-Active-brightgreen.svg)]()
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)]()
[![License](https://img.shields.io/badge/License-MIT-green.svg)]()

A standalone, zero-dependency 1-click database repair utility for the **Antigravity** desktop coding assistant. 

This utility recovers "disappeared" conversation histories and re-maps them back to their respective sidebar folders after sudden system crashes, restarts, or laptop power-offs.

---

## ⚡ The Problem We Faced

If your laptop suddenly dies, restarts, or the Antigravity client crashes, you might reopen the app only to find a heart-stopping sight:
* **All project folders in the sidebar are completely empty** ("No conversations yet").
* It looks as though weeks of valuable conversations, prompts, and context have vanished forever.

### Why does this happen?
Antigravity stores your conversation logs in SQLite databases (`state.vscdb`), but it keeps track of sidebar assignments using a backend protobuf sync file (`agyhub_summaries_proto.pb`). 
* When a crash occurs, this protobuf file is often wiped or corrupted.
* Even though your actual chat histories are still safely stored in the database, Antigravity doesn't know how to map them to the UI, rendering them invisible in the sidebar.

---

## 💡 The Solution

We built this script to scan your local Antigravity directories, extract your intact conversation records from the SQLite databases, and reconstruct a healthy `agyhub_summaries_proto.pb` file. 

This brings all your conversations back into the app's database index without losing a single line of history.

### What the script does under the hood:
1. **Safety Process-Lock Check:** Verifies if Antigravity is currently running. If it is, it stops and warns you to close the application so it doesn't overwrite your databases.
2. **Dynamic Path Resolution:** Automatically detects your Windows user profile and finds the correct AppData folder dynamically (no hardcoded user paths like `C:\Users\LENOVO`).
3. **Automatic Backup:** Generates timestamped backups of your files before making any modifications.
4. **Protobuf & SQLite Re-Indexing:** Rebuilds the folder mapping structures and writes a clean state back.

---

## 🚀 How to Use (Quick Start)

### Method 1: The 1-Click Executable (No Setup Required) 🌟
If you are a non-technical user or just want a quick fix:
1. **Close the Antigravity desktop application.**
2. Double-click the **`restore_antigravity.exe`** file in this repository.
3. Read the console prompts. (If you forgot to close Antigravity, it will alert you to close it first).
4. Once completed, the tool will display a success message. Press **Enter** to close the window.
5. Reopen Antigravity.

---

### Method 2: Running the Node.js Script (For Developers)
If you prefer running raw code directly:
1. Ensure you have **Node.js v22+** installed (required for native SQLite support).
2. **Close the Antigravity desktop application.**
3. Open your terminal in this repository's folder.
4. Run:
   ```bash
   node restore_antigravity.js
   ```
5. Reopen Antigravity.

---

## ℹ️ CRITICAL TIP: If folders still look empty after running!

> [!IMPORTANT]
> **Do not panic if folders in your sidebar do not immediately populate upon opening the app!** This is standard behavior for how Antigravity syncs folders on start.

To bring them back onto your sidebar:
1. Click on the **Conversation History** search button/menu inside Antigravity.
2. You will see a list of all your restored conversations here.
3. **Click on any conversation** in the list to open it.
4. Once opened, it will automatically link back and re-assign itself to its designated project folder on the sidebar!

---

## 🛠️ Packaging (For Developers)

To compile the `restore_antigravity.js` script into the standalone `restore_antigravity.exe` binary yourself, we use Node.js's built-in **SEA (Single Executable Application)** compiler configuration:

1. Run the build script:
   ```bash
   node build_exe.js
   ```
2. The output executable will be generated as `restore_antigravity.exe`.
