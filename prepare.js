// node prepare.js web     -> copies index.html into www/
// node prepare.js android -> app name "J&K Rent Assessment", location permission, app icon
const fs = require('fs'), path = require('path');
const step = process.argv[2];
if (step === 'web') {
  fs.mkdirSync(path.join(__dirname, 'www'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'index.html'), path.join(__dirname, 'www', 'index.html'));
  console.log('index.html copied to www/');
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
}
