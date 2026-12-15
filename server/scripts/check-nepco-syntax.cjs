const vm = require('node:vm');
const fs = require('node:fs');
new vm.Script(fs.readFileSync('src/lib/nepco-sync.js','utf8'));
console.log('NEPCO connector syntax OK');