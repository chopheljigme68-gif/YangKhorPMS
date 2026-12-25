// Yangkhor runs one workspace. Multi-workspace support is kept in the code
// for later and switched back on with MULTI_WORKSPACE=true.
const MULTI_WORKSPACE = process.env.MULTI_WORKSPACE === "true";

module.exports = { MULTI_WORKSPACE };
