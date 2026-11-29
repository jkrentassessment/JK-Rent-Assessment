// node prepare.js web     -> copies index.html into www/
// node prepare.js android -> sets the app name shown under the icon to "J&K Rent Assessment"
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
}
