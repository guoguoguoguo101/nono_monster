# 3D 模型预览

本地实现与验证已完成，尚未单独部署。本功能不修改文件上传、COS 直传、上传队列或大小限制；部署时应与负责上传功能的改动一起检查和发布。

支持 GLB、FBX、OBJ、STL。GLB 沿用 model-viewer；其他格式使用 Three.js 0.183.2，模块按需加载。新增预览支持旋转、缩放、平移、下载进度、停止、重试、首次预览时生成缩略图，以及手动重新生成缩略图。原文件始终保持原格式。

- FBX 支持 ASCII 和二进制，支持文件内嵌的常见图片贴图。独立的外部贴图不会自动请求，缺失时使用基础材质并显示提示。
- OBJ 支持网格；单独的 MTL 和图片不在这一版的单文件预览范围内，缺失时提示并以基础材质显示。
- STL 支持 ASCII 与二进制，二进制中可识别的顶点颜色会参与显示。
- FBX/OBJ/STL 预览上限 32 MiB、200 万顶点；文件大小超限会在下载原文件前提示。GLB 既有预览限制不变。复杂模型建议简化网格或导出为 GLB。
- 同账号复用已有的有界原文件内存缓存，复用前仍通过 HEAD 重新验证权限。关闭预览时释放 WebGL、纹理、几何体和内部 Blob URL。

历史素材通过 `shared/model-formats.js` 和 `server/db.js` 的读取适配按扩展名识别，不执行全库迁移，不重写原文件或无关元数据。首次预览生成的缩略图仍受上传者/管理员权限控制。文件卡片按文件名识别模型标签，兼容旧的普通文件卡片。

主要文件：`src/components/MultiModelPreview.jsx`、`src/lib/multi-model-viewer.js`、`src/components/ModelPreview.jsx`、`src/lib/model-renderer.js`、`shared/model-formats.js`、`server/db.js`、`src/canvas/FileCardShape.jsx`、`src/lib/util.js`、`src/styles.css`，以及 package.json/package-lock.json 中新增的直接 Three.js 依赖。

验证命令：

```sh
npm run build
node --test server/test/model-formats.test.js server/test/model-preview.test.js
npx playwright test e2e/multi-model-preview.spec.js e2e/model-preview.spec.js
```

浏览器验证覆盖 OBJ、ASCII/二进制 STL、ASCII/二进制 FBX、内嵌贴图、外部贴图隔离、非空缩略图、旋转交互、手动重新生成、原字节保留、历史元数据识别、缓存复用和权限重新验证、损坏模型、尺寸保护与资源释放。样例由测试代码生成，截图保存在 `../outputs/preview-*.png`。
