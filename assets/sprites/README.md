# 贴图资源目录（预留）

当前第一版所有奶蛙兵种与装备均由 `src/render/frogRenderer.js` 以 Canvas 2D 矢量分层绘制，改色与换装零依赖、双击 `index.html` 即可运行。

后续如需替换为 PNG 贴图，可将图片放入本目录，并在 `src/config/units.js` 对应兵种的 `visual.sprite` 中配置资源路径即可。
