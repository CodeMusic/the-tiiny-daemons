// The files in app/vendor/companion are the companion's own, copied by tools/copy_daemons.py and never edited. They import
// each other the way Node does, "./voices.js" for voices.ts; Metro is told that a ".js" from there is the ".ts".
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const vendor = path.join(__dirname, "vendor") + path.sep;
const resolveOther = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const resolve = resolveOther ?? context.resolveRequest;
  if (context.originModulePath.startsWith(vendor) && name.startsWith(".") && name.endsWith(".js"))
    return resolve(context, name.slice(0, -3), platform);
  return resolve(context, name, platform);
};
module.exports = config;
