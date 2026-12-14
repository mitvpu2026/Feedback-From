'use strict';
const { backup, close } = require('./db');
backup()
  .then(f => { console.log('Backup written: ' + f); return close(); })
  .catch(err => { console.error(err.message); process.exit(1); });
