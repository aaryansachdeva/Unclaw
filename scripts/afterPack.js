// electron-builder afterPack hook (runs before signing).
//
// App Transport Security: electron-builder always writes
// NSAllowsArbitraryLoads=true into the app's Info.plist (configureLocalhostAts
// in app-builder-lib), which lets any Cocoa networking in the process speak
// plain HTTP to any host. Nothing needs that: Chromium's network stack does not
// use ATS at all, Squirrel.Mac fetches the update ZIP over https, and the
// localhost hop electron-updater uses is covered by NSAllowsLocalNetworking
// plus the localhost / 127.0.0.1 exception domains, which stay.
//
// Security audit 2026-10-26 (Low: NSAllowsArbitraryLoads).

const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const plist = path.join(context.appOutDir, appName, 'Contents', 'Info.plist');
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :NSAppTransportSecurity:NSAllowsArbitraryLoads', plist], { stdio: 'pipe' });
    console.log('[afterPack] removed NSAllowsArbitraryLoads from Info.plist');
  } catch (err) {
    // Absent already is fine; anything else should stop the build so a
    // permissive plist never ships silently.
    const msg = String(err && err.stderr ? err.stderr : err);
    if (!/Does Not Exist/i.test(msg)) throw err;
  }
};
