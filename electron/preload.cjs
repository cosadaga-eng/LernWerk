const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("lernfokusDesktop", {
  isDesktop: true,
  platform: process.platform,
});
