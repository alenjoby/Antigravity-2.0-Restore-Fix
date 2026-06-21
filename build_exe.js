const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const scriptName = 'restore_antigravity.js';
const exeName = 'restore_antigravity.exe';
const configName = 'sea-config.json';
const blobName = 'sea-prep.blob';

try {
  console.log("Building standalone executable using Node.js SEA...");

  // 1. Create sea-config.json
  const config = {
    main: scriptName,
    output: blobName
  };
  fs.writeFileSync(configName, JSON.stringify(config, null, 2));
  console.log(`- Created ${configName}`);

  // 2. Generate the preparation blob
  console.log("- Generating preparation blob...");
  execSync(`node --experimental-sea-config ${configName}`);

  // 3. Copy Node.js executable
  console.log("- Copying Node.js binary...");
  const nodePath = process.execPath;
  fs.copyFileSync(nodePath, exeName);
  console.log(`- Copied Node.js to ${exeName}`);

  // 4. Inject the blob into the copied binary
  console.log("- Injecting blob into executable...");
  // postject syntax for Windows:
  // npx postject <executable> NODE_SEA_BLOB <blob> --sentinel-fuse NODE_SEA_FUSE_f10e3d28570e85bc5b7a0c28b239ec2f
  execSync(`npx -y postject ${exeName} NODE_SEA_BLOB ${blobName} --sentinel-fuse NODE_SEA_FUSE_f10e3d28570e85bc5b7a0c28b239ec2f`);
  console.log(`- Injected blob successfully.`);

  // 5. Cleanup
  console.log("- Cleaning up temporary build files...");
  if (fs.existsSync(configName)) fs.unlinkSync(configName);
  if (fs.existsSync(blobName)) fs.unlinkSync(blobName);

  console.log(`\n[SUCCESS] Standalone executable created: ${exeName}`);
} catch (e) {
  console.error("\n[ERROR] Build failed:", e.message);
  // Cleanup on failure
  try {
    if (fs.existsSync(configName)) fs.unlinkSync(configName);
    if (fs.existsSync(blobName)) fs.unlinkSync(blobName);
  } catch(err) {}
  process.exit(1);
}
