const path = require('path');

// Resolve babel-preset-expo through expo so npm nesting never breaks Babel lookup.
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [path.dirname(require.resolve('expo/package.json'))],
});

module.exports = function (api) {
  api.cache(true);
  return {
    // Disable auto-injection so react-native-reanimated/plugin runs exactly once below.
    presets: [[expoPreset, { reanimated: false, worklets: false }]],
    plugins: ['react-native-reanimated/plugin'],
  };
};
