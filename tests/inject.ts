// Usage: DATA_DIR=... node inject.ts <channel> <address> <externalId> <text> [attachment]
const { receive } = await import(process.cwd() + '/src/actions.ts');
const [channel, address, externalId, text, attachment] = process.argv.slice(2);
console.log(await receive({ channel, address, externalId, text, attachment }));
process.exit(0);
