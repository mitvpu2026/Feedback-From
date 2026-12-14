'use strict';
const { connect, col, close } = require('./db');

(async () => {
  await connect();
  const s = await col().settings.findOne({ k: 'schema_version' });
  console.log('MongoDB connected. Schema version: ' + (s ? s.v : '3'));
  await close();
})().catch(err => { console.error(err.message); process.exit(1); });
