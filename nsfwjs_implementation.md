# NSFW 检测功能实现说明

## 概述
本项目实现了一个在浏览器后台线程中运行的NSFW（Not Safe For Work）内容检测功能，使用真实的NSFW.js库进行准确的内容识别，避免阻塞前端UI线程。

## 技术架构

### 1. Web Worker 实现
- 使用 Web Worker 在后台线程运行NSFW检测
- 避免长时间的图像处理阻塞主线程
- 支持TensorFlow.js和NSFW.js库在Worker环境中运行

### 2. 改进的 Worker (`public/workers/nsfw-worker-improved.js`)
- 动态加载 TensorFlow.js 和 NSFW.js 库
- 使用预训练的 MobileNet 模型进行图像分类
- 支持五类图像分类：Drawings, Hentai, Neutral, Porn, Sexy
- 实现了内存管理和Tensor清理

### 3. 缓存机制
- 使用 IndexedDB 存储检测结果
- 设置7天过期时间
- 避免重复检测相同图片

## 实现细节

### Worker 功能
```javascript
// 主要消息类型
- 'CLASSIFY_IMAGE': 通过图片URL进行分类
- 'CLASSIFY_IMAGE_DATA': 通过ImageData对象进行分类
- 'LOAD_MODEL': 预加载模型
- 'CHECK_CACHE': 检查缓存结果
- 'SAVE_CACHE': 保存检测结果到缓存
- 'CLEANUP_CACHE': 清理过期缓存
```

### 检测逻辑
- NSFW判断基于 "Hentai"、"Porn" 或 "Sexy" 类别的置信度 > 0.5
- 返回详细预测结果，包含各分类的概率
- 在主线程将图片转换为224x224的ImageData传递给Worker

### 内存管理
- 正确处理Tensor对象的内存释放
- 防止内存泄漏
- 在完成检测后清理临时Tensor对象

## 使用方式

### 在组件中使用
```typescript
import teenMode from '~/composables/useTeenMode'

// 检测图片内容
const result = await teenMode.classifyImage(imageUrl, cacheKey)
if (result.isNSFW) {
  // 处理NSFW内容
  showWarning()
}
```

### 青少年模式控制
```typescript
// 开启/关闭青少年模式
teenMode.toggleTeenMode()
```

## 性能优化

1. **线程分离**：计算密集型的图像分析在Worker中运行，不阻塞UI
2. **模型优化**：使用量化的MobileNet模型，平衡准确性和性能
3. **缓存策略**：避免重复检测，提高响应速度
4. **图像预处理**：将图像调整为模型期望的尺寸，减少计算量

## 部署说明

1. 确保CDN资源可访问（TensorFlow.js 和 NSFW.js）
2. 如需离线使用，可将模型文件放在 `public/models/nsfw_model/` 目录下
3. Worker文件路径为 `public/workers/nsfw-worker-improved.js`

## 优势

1. **高性能**：在后台线程运行，不影响UI响应
2. **准确性**：使用真实的机器学习模型，而非启发式算法
3. **可扩展**：支持详细的分类结果和置信度
4. **内存友好**：正确的内存管理和垃圾回收
5. **缓存优化**：减少重复计算和网络请求