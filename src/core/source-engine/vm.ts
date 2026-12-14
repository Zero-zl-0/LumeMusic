import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'

import forge from 'node-forge'
import { message } from './types'
import { lxRuntime, lxBinary, scriptHeader } from './lx-runtime'
function bridge(op: string, data: string): string {
  if (data.length > 1500000) throw new Error('数据过大')
  const args: unknown = JSON.parse(data)
  if (!Array.isArray(args) || args.length > 5) throw new Error('参数错误')
  if (op.startsWith('lx')) return lxBinary(op, args)
  const [value, key, iv, mode] = args.map((v: unknown) => String(v))
  const { util } = forge
  switch (op) {
    case 'md5':
      return forge.md.md5.create().update(value, 'utf8').digest().toHex()
    case 'sha256':
      return forge.md.sha256.create().update(value, 'utf8').digest().toHex()
    case 'base64Encode':
      return util.encode64(util.encodeUtf8(value))
    case 'base64Decode':
      return util.decodeUtf8(util.decode64(value))
    case 'buffer':
      return JSON.stringify(Array.from(new TextEncoder().encode(value)))
    case 'text':
      if (!Array.isArray(args[0])) throw new Error('需要字节数组')
      return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(args[0]))
    case 'aesEncrypt':
    case 'aesDecrypt': {
      const k = util.encodeUtf8(key),
        vector = util.encodeUtf8(iv ?? '')
      if (
        ![16, 24, 32].includes(k.length) ||
        !['CBC', 'ECB'].includes(mode) ||
        (mode === 'CBC' && vector.length !== 16)
      )
        throw new Error('AES 参数错误')
      const cipher =
        op === 'aesEncrypt'
          ? forge.cipher.createCipher(mode === 'CBC' ? 'AES-CBC' : 'AES-ECB', k)
          : forge.cipher.createDecipher(mode === 'CBC' ? 'AES-CBC' : 'AES-ECB', k)
      cipher.start({ iv: vector })
      cipher.update(
        util.createBuffer(op === 'aesEncrypt' ? util.encodeUtf8(value) : util.decode64(value)),
      )
      if (!cipher.finish()) throw new Error('AES 处理失败')
      const bytes = cipher.output.getBytes()
      return op === 'aesEncrypt' ? util.encode64(bytes) : util.decodeUtf8(bytes)
    }
    case 'rsaEncrypt': {
      if (key.length > 4096) throw new Error('公钥过长')
      const rsa = forge.pki.publicKeyFromPem(key)
      return forge.util.encode64(
        rsa.encrypt(forge.util.encodeUtf8(value), 'RSA-OAEP', { md: forge.md.sha256.create() }),
      )
    }
    default:
      throw new Error('未知操作')
  }
}
export type Invocation = { code: string; method: string; args: unknown[] }
export type Answer = { id: number; value?: unknown; error?: string }
export async function createVM({ code, method, args }: Invocation, post: (msg: unknown) => void) {
  const header = scriptHeader(code)
  const mod = await newQuickJSWASMModuleFromVariant(variant)
  const ctx = mod.newContext()
  ctx.runtime.setMemoryLimit(16 * 1024 * 1024)
  ctx.runtime.setMaxStackSize(512 * 1024)
  let deadline = Date.now() + 1200
  ctx.runtime.setInterruptHandler(() => Date.now() > deadline)
  const send = ctx.newFunction('__send', (raw) => {
    const data = ctx.getString(raw)
    if (data.length > 2000000) throw new Error('音源返回数据过大')
    post(JSON.parse(data))
  })
  const call = ctx.newFunction('__call', (op, data) =>
    // QuickJS string marshalling stops at NUL. Escape binary strings across the boundary.
    ctx.newString(JSON.stringify(bridge(ctx.getString(op), ctx.getString(data)))),
  )
  ctx.setProp(ctx.global, '__send', send)
  send.dispose()
  ctx.setProp(ctx.global, '__call', call)
  call.dispose()
  const evaluate = (statement: string) => {
    deadline = Date.now() + 1200
    const result = ctx.evalCode(statement, 'source.js', { type: 'global' })
    if (result.error) {
      const reason = ctx.dump(result.error) as { message?: string }
      result.error.dispose()
      throw new Error(reason?.message ?? '音源执行失败')
    }
    result.value.dispose()
    const jobs = ctx.runtime.executePendingJobs()
    if (jobs.error) {
      jobs.error.dispose()
      throw new Error('异步任务失败')
    }
  }
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  const dispose = () => {
    for (const handle of timers.values()) clearTimeout(handle)
    timers.clear()
    ctx.dispose()
  }
  if (header) {
    let count = 0
    const timer = ctx.newFunction('__timer', (key, delay) => {
      const id = ctx.getNumber(key)
      const ms = ctx.getNumber(delay)
      if (!Number.isSafeInteger(id)) throw Error('计时器编号无效')
      clearTimeout(timers.get(id))
      timers.delete(id)
      if (ms < 0) return
      if (++count > 256 || timers.size >= 32) throw Error('脚本定时器过多')
      timers.set(
        id,
        setTimeout(
          () => {
            timers.delete(id)
            try {
              evaluate('globalThis.__tick(' + id + ')')
            } catch (error) {
              post({ kind: 'error', value: message(error) })
            }
          },
          Math.min(ms, 15000),
        ),
      )
    })
    ctx.setProp(ctx.global, '__timer', timer)
    timer.dispose()
  }
  try {
    evaluate(`(()=>{
 const send=globalThis.__send,rawCall=globalThis.__call
 const parse=JSON.parse
 const call=(op,params)=>parse(rawCall(op,params))
 delete globalThis.__send;delete globalThis.__call
 const api=names=>Object.fromEntries(names.map(name=>[name,(...args)=>call(name,JSON.stringify(args))]))
 let seq=0
 const pending=new Map()
 globalThis.__reply=({id,value,error})=>{
 const req=pending.get(id);if(!req)return
 pending.delete(id);if(error)req.reject(Error(error));else req.resolve(value)
 }
 const utils=api(['base64Encode','base64Decode','text'])
 utils.buffer=s=>JSON.parse(call('buffer',JSON.stringify([s])))
 globalThis.$glassApi=Object.freeze({
 request:(url,options={})=>new Promise((resolve,reject)=>{
 const id=++seq;pending.set(id,{resolve,reject})
 send(JSON.stringify({kind:'request',id,value:{...options,url}}))
 }),
 crypto:Object.freeze(api(['md5','sha256','aesEncrypt','aesDecrypt','rsaEncrypt'])),
 utils:Object.freeze(utils)
 })
 const metaInfo=${JSON.stringify(header)}
 if(metaInfo){
 const timer=globalThis.__timer,callbacks=new Map()
 delete globalThis.__timer
 let serial=0
 globalThis.setTimeout=(fn,ms,...args)=>{
 if(typeof fn!=='function')throw TypeError('需要回调函数')
 const id=++serial
 timer(id,Math.max(0,Number(ms)||0))
 callbacks.set(id,()=>fn(...args))
 return id
 }
 globalThis.clearTimeout=id=>{if(callbacks.delete(id))timer(id,-1)}
 globalThis.__tick=id=>{const fn=callbacks.get(id);callbacks.delete(id);fn?.()}
 const script=${JSON.stringify(code)}
 const invokeLX=(${lxRuntime})(metaInfo,script,call)
 const run=Function(script)
 Promise.resolve(run()).then(()=>invokeLX(${JSON.stringify(method)},${JSON.stringify(args)}))
 .then(value=>send(JSON.stringify({kind:'done',value})))
 .catch(error=>send(JSON.stringify({kind:'error',value:String(error)})))
 return
 }
 const module={exports:{}}
 const load=Function('module','exports','"use strict";\\n'+${JSON.stringify(code)})
 load(module,module.exports)
 const plugin=module.exports.default??module.exports
 for(const key of ['search','getMusicUrl','getLyric','getPic']){
 if(typeof plugin[key]!=='function')throw Error('缺少方法 '+key)
 }
 const method=${JSON.stringify(method)}
 Promise.resolve(method==='meta'?plugin.meta:plugin[method](...${JSON.stringify(args)}))
 .then(value=>send(JSON.stringify({kind:'done',value})))
 .catch(err=>send(JSON.stringify({kind:'error',value:String(err)})))
 })()`)
  } catch (e) {
    dispose()
    throw new Error(message(e))
  }
  return {
    reply: (answer: Answer) => evaluate('globalThis.__reply(' + JSON.stringify(answer) + ')'),
    dispose,
  }
}
