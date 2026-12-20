const appJson = require('./app.json');

module.exports = ({ config }) => {
  const base = appJson.expo || config || {};
  const runNumber = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '', 10);
  const existingVersionCode = base.android?.versionCode ?? 1;

  return {
    ...base,
    android: {
      ...(base.android || {}),
      versionCode:
        Number.isInteger(runNumber) && runNumber > 0
          ? runNumber + 100
          : existingVersionCode,
    },
  };
};
