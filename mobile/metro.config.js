// Lets the UI preview read the contract examples in ../contracts (single source, no copies).
const {getDefaultConfig}=require('expo/metro-config');
const path=require('path');
const config=getDefaultConfig(__dirname);
config.watchFolders=[...(config.watchFolders??[]),path.resolve(__dirname,'../contracts')];
module.exports=config;
