// 改进的 NSFW 检测 Worker
// 使用真实的 nsfwjs 库进行检测，运行在后台线程避免阻塞 UI

// 用于加载模型的函数（将在 worker 中动态导入）
let nsfwjs = null;
let model = null;
let modelLoadingPromise = null;

// 动态加载 NSFWJS 库和模型
const loadModel = async () => {
  if (model) return model;
  
  if (modelLoadingPromise) {
    return modelLoadingPromise;
  }

  modelLoadingPromise = (async () => {
    try {
      // 动态导入 TensorFlow.js 和 NSFWJS
      if (!self.tf) {
        // 在 worker 环境中加载 tfjs
        const tfModule = await importScripts('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
      }
      
      // 由于在 worker 中无法直接 import 模块，我们需要通过 CDN 方式引入
      // 实际上，在 worker 中我们需要另一种方式来加载 nsfwjs
      // 我们将把模型文件放在 public 目录下，通过相对路径加载
      
      // 等待 TensorFlow.js 初始化
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // 加载 NSFW 模型
      // 注意：在实际部署时，我们需要确保模型文件在 public 目录下
      model = await self.nsfwjs.load('/models/nsfw_model/', { type: 'graph' });
      console.log('NSFW 模型加载成功');
      return model;
    } catch (error) {
      console.error('模型加载失败:', error);
      throw error;
    }
  })();

  return modelLoadingPromise;
};

// 消息处理器
self.addEventListener('message', async (event) => {
  const { id, type, payload } = event.data;

  try {
    switch (type) {
      case 'CLASSIFY_IMAGE':
        // 确保模型已加载
        await loadModel();
        const result = await classifyImage(payload.imageUrl, payload.cacheKey);
        postMessage({ id, type: 'CLASSIFICATION_RESULT', result, success: true });
        break;

      case 'CLASSIFY_IMAGE_DATA':
        // 确保模型已加载
        await loadModel();
        const resultFromData = await classifyImageData(payload.imageData, payload.cacheKey);
        postMessage({ id, type: 'CLASSIFICATION_RESULT', result: resultFromData, success: true });
        break;

      case 'LOAD_MODEL':
        const loadedModel = await loadModel();
        postMessage({ id, type: 'MODEL_LOADED', success: true });
        break;

      case 'CHECK_CACHE':
        const cachedResult = await getCachedResult(payload.cacheKey);
        postMessage({ 
          id, 
          type: 'CACHE_RESULT', 
          result: cachedResult, 
          success: true 
        });
        break;

      case 'SAVE_CACHE':
        await cacheResult(payload.cacheKey, payload.result);
        postMessage({ id, type: 'CACHE_SAVED', success: true });
        break;

      case 'CLEANUP_CACHE':
        await cleanupExpiredCache();
        postMessage({ id, type: 'CACHE_CLEANED', success: true });
        break;

      default:
        throw new Error(`Unknown message type: ${type}`);
    }
  } catch (error) {
    console.error('Worker error:', error);
    postMessage({ 
      id, 
      type: 'ERROR', 
      error: error.message, 
      success: false 
    });
  }
});

// 使用 NSFWJS 模型分类图像
async function classifyImage(imageUrl, cacheKey = null) {
  // 检查缓存
  if (cacheKey) {
    const cachedResult = await getCachedResult(cacheKey);
    if (cachedResult !== null) {
      return {
        isNSFW: cachedResult.isNSFW,
        predictions: cachedResult.predictions,
        fromCache: true,
        cacheKey,
        method: 'cache'
      };
    }
  }

  try {
    // 使用 tf.browser.fromPixels 不适用于 URL，所以我们需要先加载图像
    // 这里需要一种方式在 worker 中加载图像
    const response = await fetch(imageUrl);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    
    // 进行预测
    const predictions = await model.classify(bitmap);
    
    // 判断是否为 NSFW 内容
    // 通常 "Hentai" 和 "Porn" 类别的置信度较高时认为是 NSFW
    const isNSFW = predictions.some(p => 
      (p.className === 'Hentai' || p.className === 'Porn' || p.className === 'Sexy') && 
      p.probability > 0.5
    );

    const result = {
      isNSFW,
      predictions: predictions.map(p => ({
        className: p.className,
        probability: p.probability
      })),
      fromCache: false,
      cacheKey,
      method: 'nsfwjs'
    };

    // 缓存结果
    if (cacheKey) {
      await cacheResult(cacheKey, result);
    }

    return result;
  } catch (error) {
    console.error('[Worker] 图像分类失败:', error);
    return {
      isNSFW: false,
      predictions: [],
      fromCache: false,
      cacheKey,
      error: error.message,
      method: 'error'
    };
  }
}

// 使用 NSFWJS 模型分类图像数据
async function classifyImageData(imageData, cacheKey = null) {
  // 检查缓存
  if (cacheKey) {
    const cachedResult = await getCachedResult(cacheKey);
    if (cachedResult !== null) {
      return {
        isNSFW: cachedResult.isNSFW,
        predictions: cachedResult.predictions,
        fromCache: true,
        cacheKey,
        method: 'cache'
      };
    }
  }

  try {
    // 将图像数据转换为 tensor
    const tensor = self.tf.tensor3d(imageData.data, [imageData.height, imageData.width, 4]);
    // 调整大小到模型期望的尺寸 (通常为 299x299 或 224x224)
    const resized = self.tf.image.resizeBilinear(tensor, [224, 224]);
    // 转换为适合模型的格式
    const normalized = resized.div(255.0);
    // 扩展维度以匹配模型输入要求
    const batched = normalized.expandDims(0);

    // 进行预测
    const predictionsTensor = model.predict(batched);
    const predictionsArray = await predictionsTensor.data();
    
    // 获取类别名称（这取决于模型的具体输出）
    const classNames = ['Drawings', 'Hentai', 'Neutral', 'Porn', 'Sexy'];
    const predictions = classNames.map((className, index) => ({
      className,
      probability: predictionsArray[index]
    }));

    // 判断是否为 NSFW 内容
    const isNSFW = predictions.some(p => 
      (p.className === 'Hentai' || p.className === 'Porn' || p.className === 'Sexy') && 
      p.probability > 0.5
    );

    const result = {
      isNSFW,
      predictions,
      fromCache: false,
      cacheKey,
      method: 'nsfwjs'
    };

    // 缓存结果
    if (cacheKey) {
      await cacheResult(cacheKey, result);
    }

    return result;
  } catch (error) {
    console.error('[Worker] 图像数据分析失败:', error);
    return {
      isNSFW: false,
      predictions: [],
      fromCache: false,
      cacheKey,
      error: error.message,
      method: 'error'
    };
  }
}

// 获取缓存结果 (使用 IndexedDB)
async function getCachedResult(cacheKey) {
  return new Promise((resolve) => {
    const request = indexedDB.open('NSFWCache', 1);
    
    request.onerror = () => resolve(null);
    
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('results')) {
        const store = db.createObjectStore('results', { keyPath: 'key' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
    
    request.onsuccess = (event) => {
      const db = event.target.result;
      const transaction = db.transaction(['results'], 'readonly');
      const store = transaction.objectStore('results');
      const getRequest = store.get(cacheKey);
      
      getRequest.onsuccess = () => {
        const result = getRequest.result;
        if (result && result.expires > Date.now()) {
          resolve(result.data);
        } else {
          resolve(null);
        }
      };
      
      getRequest.onerror = () => resolve(null);
    };
  });
}

// 缓存结果 (使用 IndexedDB)
async function cacheResult(cacheKey, result) {
  return new Promise((resolve) => {
    const request = indexedDB.open('NSFWCache', 1);
    
    request.onerror = () => resolve(false);
    
    request.onsuccess = (event) => {
      const db = event.target.result;
      const transaction = db.transaction(['results'], 'readwrite');
      const store = transaction.objectStore('results');
      
      const data = {
        key: cacheKey,
        data: result,
        timestamp: Date.now(),
        expires: Date.now() + (7 * 24 * 60 * 60 * 1000) // 7天过期
      };
      
      store.put(data);
      
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
    };
  });
}

// 清理过期缓存
async function cleanupExpiredCache() {
  return new Promise((resolve) => {
    const request = indexedDB.open('NSFWCache', 1);
    
    request.onsuccess = (event) => {
      const db = event.target.result;
      const transaction = db.transaction(['results'], 'readwrite');
      const store = transaction.objectStore('results');
      const index = store.index('timestamp');
      const now = Date.now();
      
      index.openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          if (cursor.value.expires < now) {
            cursor.delete();
          }
          cursor.continue();
        }
      };
      
      transaction.oncomplete = () => resolve(true);
    };
  });
}

// 定期清理过期缓存
setInterval(cleanupExpiredCache, 60 * 60 * 1000); // 每小时清理一次