import { defineEventHandler, getQuery } from 'h3'
import { alistClient } from '../../utils/alistClient'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  let path = query.path as string || '/'
  
  // 验证和清理路径，防止路径遍历攻击
  if (typeof path !== 'string') {
    path = '/'
  }
  
  // 移除路径中的相对路径引用
  path = path.replace(/(\.\.\/|\.\/)/g, '')
  
  // 确保路径以 / 开头
  if (!path.startsWith('/')) {
    path = '/' + path
  }
  
  try {
    const files = await alistClient.getFiles(path)
    return { 
      code: 200,
      data: files 
    }
  } catch (error: any) {
    console.error(`Error in alist list API for path "${path}":`, error)
    return {
      code: 500,
      message: 'Internal server error'
    }
  }
})