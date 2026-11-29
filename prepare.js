// node prepare.js web [play] -> copies index.html into www/ (play = free Google Play version)
// node prepare.js android -> app name "J&K Rent Assessment", location permission, app icon
const fs = require('fs'), path = require('path');
const step = process.argv[2];
if (step === 'web') {
  // "node prepare.js web play" builds the free Google Play version (no developer-fee paywall)
  fs.mkdirSync(path.join(__dirname, 'www'), { recursive: true });
  let html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  if (process.argv[3] === 'play') {
    if (!html.includes('const PAY={')) throw new Error('PAY config not found');
    html = html.replace('const PAY={', 'const PAY={free:true,');
  }
  fs.writeFileSync(path.join(__dirname, 'www', 'index.html'), html);
  console.log('www/index.html written' + (process.argv[3] === 'play' ? ' (free Play version)' : ''));
}
if (step === 'android') {
  const f = path.join(__dirname, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml');
  let x = fs.readFileSync(f, 'utf8');
  x = x.replace(/(<string name="(app_name|title_activity_main)">)[^<]*(<\/string>)/g, '$1J&amp;K Rent Assessment$3');
  fs.writeFileSync(f, x);
  console.log('App name set:\n' + x);
  // location permission for the "Use my current location" button
  const m = path.join(__dirname, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  let mx = fs.readFileSync(m, 'utf8');
  for (const perm of ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'])
    if (!mx.includes(perm)) mx = mx.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`);
  fs.writeFileSync(m, mx);
  console.log('Location permission added');
  // app icon from icons/res (logo)
  const copyDir = (a, b) => { for (const e of fs.readdirSync(a, { withFileTypes: true })) { const s1 = path.join(a, e.name), d1 = path.join(b, e.name); if (e.isDirectory()) { fs.mkdirSync(d1, { recursive: true }); copyDir(s1, d1) } else fs.copyFileSync(s1, d1) } };
  copyDir(path.join(__dirname, 'icons', 'res'), path.join(__dirname, 'android', 'app', 'src', 'main', 'res'));
  const bg = path.join(__dirname, 'android', 'app', 'src', 'main', 'res', 'values', 'ic_launcher_background.xml');
  if (fs.existsSync(bg)) fs.writeFileSync(bg, fs.readFileSync(bg, 'utf8').replace(/#[0-9A-Fa-f]{6,8}/, '#FFFFFF'));
  console.log('App icon set');
  // version from the GitHub build number, so every Play upload gets a higher versionCode
  const run = parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
  const g = path.join(__dirname, 'android', 'app', 'build.gradle');
  let gx = fs.readFileSync(g, 'utf8');
  gx = gx.replace(/versionCode\s+\d+/, `versionCode ${run}`).replace(/versionName\s+"[^"]*"/, `versionName "1.${Math.floor(run / 100)}.${run % 100}"`);
  fs.writeFileSync(g, gx);
  console.log(`Version set: code ${run}`);
}
