import { usesLX } from './lx'
import forge from 'node-forge'
import { Unzlib, zlibSync } from 'fflate'
export function lxBinary(op: string, args: unknown[]) {
  const { util } = forge
  function bytes(v: unknown): Uint8Array {
    if (!Array.isArray(v) || v.length > 300000) throw Error('LX 字节数组无效')
    return Uint8Array.from(v)
  }
  const binary = (v: unknown) => {
    const data = bytes(v)
    let result = ''
    for (let i = 0; i < data.length; i += 16384)
      result += util.binary.raw.encode(data.subarray(i, i + 16384))
    return result
  }
  const encoded = (s: string) => JSON.stringify(Array.from(util.binary.raw.decode(s)))
  switch (op) {
    case 'lxFrom': {
      const value = String(args[0])
      switch (String(args[1]).toLowerCase()) {
        case 'base64':
          return encoded(util.decode64(value))
        case 'hex':
          return encoded(util.hexToBytes(value))
        case 'latin1':
        case 'binary':
          return encoded(value)
        default:
          return encoded(util.encodeUtf8(value))
      }
    }
    case 'lxString': {
      const raw = binary(args[0])
      switch (String(args[1]).toLowerCase()) {
        case 'base64':
          return util.encode64(raw)
        case 'hex':
          return util.bytesToHex(raw)
        case 'latin1':
        case 'binary':
          return raw
        default:
          return util.decodeUtf8(raw)
      }
    }
    case 'lxRandom': {
      const size = Number(args[0])
      if (!Number.isInteger(size) || size < 0 || size > 65536) throw Error('随机长度无效')
      return JSON.stringify(Array.from(crypto.getRandomValues(new Uint8Array(size))))
    }
    case 'lxAES': {
      const mode = String(args[1]).toLowerCase()
      if (!/^aes-(128|192|256)-(cbc|ecb)$/.test(mode)) throw Error('LX AES 模式不支持')
      const cipher = forge.cipher.createCipher(
        mode.endsWith('ecb') ? 'AES-ECB' : 'AES-CBC',
        binary(args[2]),
      )
      cipher.start({ iv: binary(args[3]) })
      cipher.update(util.createBuffer(binary(args[0])))
      if (!cipher.finish()) throw Error('LX AES 加密失败')
      return encoded(cipher.output.getBytes())
    }
    case 'lxRSA': {
      const key = String(args[1])
      if (key.length > 4096) throw Error('公钥过长')
      return encoded(forge.pki.publicKeyFromPem(key).encrypt(binary(args[0]), 'RSAES-PKCS1-V1_5'))
    }
    case 'lxDeflate':
      return JSON.stringify(Array.from(zlibSync(bytes(args[0]))))
    case 'lxInflate': {
      const input = bytes(args[0]),
        out: number[] = []
      const dec = new Unzlib((chunk) => {
        if (out.length + chunk.length > 300000) throw Error('LX 解压数据过大')
        for (const b of chunk) out.push(b)
      })
      for (let i = 0; i < input.length; i += 128)
        dec.push(input.slice(i, i + 128), i + 128 >= input.length)
      return JSON.stringify(out)
    }
    default:
      throw Error('未支持的 LX 操作')
  }
}

export function scriptHeader(code: string) {
  const comment = code.trimStart().match(/^\/\*+([\s\S]*?)\*\//)?.[1] ?? ''
  const tags = Object.fromEntries(
    Array.from(comment.matchAll(/@(name|version|description|author|homepage)\s+([^\r\n@]+)/g), (m) => [
      m[1],
      m[2].trim(),
    ]),
  )
  if (!usesLX(code)) return null
  if (!tags.name)
    tags.name = 'LX ' + forge.md.sha256.create().update(code, 'utf8').digest().toHex().slice(0, 10)
  const id =
    'lx.' +
    forge.md.sha256
      .create()
      .update(tags.name + '|' + (tags.author ?? ''), 'utf8')
      .digest()
      .toHex()
      .slice(0, 24)
  return { ...tags, id }
}

// This program runs inside QuickJS only. The legacy window alias contains no WebView properties.
export const lxRuntime = String.raw`
(info,sourceText,call)=>{
 const api=globalThis.$glassApi
 const event={request:'request',inited:'inited',updateAlert:'updateAlert'}
 let handler,descriptor,init
 const ready=new Promise(resolve=>{init=resolve})
 const invoke=(op,...args)=>call(op,JSON.stringify(args))
 const bytes=(op,...args)=>new Uint8Array(JSON.parse(invoke(op,...args)))
 const from=(value,format)=>typeof value==='string'?bytes('lxFrom',value,format):new Uint8Array(value)
 const array=value=>Array.from(from(value))
 const buffer={from,bufToString:(value,format)=>invoke('lxString',array(value),format)}
 const crypto={
 md5:api.crypto.md5,sha256:api.crypto.sha256,randomBytes:n=>bytes('lxRandom',n),
 aesEncrypt:(data,mode,key,iv)=>bytes('lxAES',array(data),mode,array(key),array(iv||[])),
 rsaEncrypt:(data,key)=>bytes('lxRSA',array(data),typeof key==='string'?key:buffer.bufToString(key))
 }
 const zlib={inflate:async data=>bytes('lxInflate',array(data)),deflate:async data=>bytes('lxDeflate',array(data))}
 const secureUrl=url=>typeof url==='string'?url.trim().replace(/^http:\/\//i,'https://'):url
 function request(url,options,cb){
 if(typeof options==='function'){cb=options;options={}}
 const {method='GET',headers={},timeout,form,formData,body}=options||{}
 let cancelled=false
 const req={method:method.toUpperCase(),headers:{}}
 for(const [key,v] of Object.entries(headers)){
 if(/^(accept|content-type|range|accept-language|cache-control|if-none-match|x-.+)$/i.test(key))req.headers[key.toLowerCase()]=String(v)
 }
 if(timeout)req.timeoutMs=Math.max(500,Math.min(10000,Math.trunc(timeout)))
 if(form){
 req.body=Object.entries(form).map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&')
 req.headers['content-type']='application/x-www-form-urlencoded'
 }else if(formData){
 const boundary='----LumeMusic'+buffer.bufToString(crypto.randomBytes(10),'hex')
 req.body=Object.entries(formData).map(([k,v])=>'--'+boundary+'\r\nContent-Disposition: form-data; name="'+k.replace(/["\r\n]/g,'')+'"\r\n\r\n'+String(v)+'\r\n').join('')+'--'+boundary+'--\r\n'
 req.headers['content-type']='multipart/form-data; boundary='+boundary
 }else if(body!=null){
 req.body=typeof body==='string'?body:JSON.stringify(body)
 if(typeof body!=='string')req.headers['content-type']??='application/json'
 }
 api.request(secureUrl(url),req).then(r=>{
 if(cancelled)return
 let data=r.body
 try{data=JSON.parse(data)}catch{}
 cb(null,{...r,statusCode:r.status,body:data},data)
 },err=>{if(!cancelled)cb(err)})
 return ()=>{cancelled=true}
 }
 const lx=Object.freeze({version:'2.0.0',env:'desktop',currentScriptInfo:Object.freeze({...info,rawScript:sourceText}),
 EVENT_NAMES:Object.freeze(event),request,utils:{buffer,crypto,zlib},
 on:(name,fn)=>{if(name==='request')handler=fn},
 send:(name,data)=>{if(name==='inited'){descriptor=data;init()}return Promise.resolve()}
 })
 globalThis.lx=lx
 globalThis.window=Object.freeze({lx})
 globalThis.console=Object.freeze({log(){},error(){},warn(){},info(){},debug(){}})
 globalThis.atob=s=>buffer.bufToString(from(s,'base64'),'binary')
 globalThis.btoa=s=>buffer.bufToString(from(s,'binary'),'base64')
 return async (method,args)=>{
 if(!descriptor)await ready
 if(!descriptor||descriptor.status===false||typeof handler!=='function')throw Error('LX 脚本未完成初始化或未注册请求处理器')
 const codes={wy:'netease',tx:'qq',kg:'kugou',kw:'kuwo'}
 const abilities={}
 for(const [key,s] of Object.entries(descriptor.sources||{})){
 if(!Object.hasOwn(codes,key)||s.type!=='music'||!s.actions?.includes('musicUrl'))continue
 const list=(s.qualitys||s.qualities||[]).filter(q=>['128k','320k','flac','flac24bit'].includes(q)).map(q=>q==='flac24bit'?'hires':q)
 if(list.length)abilities[codes[key]]=Array.from(new Set(list))
 }
 const supportedPlatforms=Object.keys(abilities)
 if(!supportedPlatforms.length)throw Error('未声明可用的网易云、QQ、酷狗或酷我 musicUrl 音源')
 if(method==='meta')return {protocol:'lx',id:info.id,name:info.name,version:info.version||'未标注',author:info.author||'未署名',homepage:info.homepage||'',supportedPlatforms,qualities:Array.from(new Set(Object.values(abilities).flat())),abilities}
 if(method!=='getMusicUrl')throw Error('此 LX 音源仅提供播放解析')
 const [musicInfo,type]=args
 const result=await handler({source:musicInfo.source,action:'musicUrl',info:{musicInfo,type}})
 if(typeof result==='string')return secureUrl(result)
 const quality=result?.quality??type
 return {...result,url:secureUrl(result?.url),quality:quality==='flac24bit'?'hires':quality}
 }
}
`
