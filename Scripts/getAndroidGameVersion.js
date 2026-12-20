import fs from 'fs'
import push from './push/push.js'
import { fetchWithRetry } from './utils/fetchWithRetry.js'
import { getWutheringWavesAndroidDownloadUrl } from './utils/wwAndroidDownloadUrl.js'

const ApiInfo = {
  GI: {
    CN: 'https://ys-api.mihoyo.com/event/download_porter/link/ys_cn/official/android_default',
    OS: '',
    name: '原神',
  },
  SR: {
    CN: 'https://api-takumi.mihoyo.com/event/download_porter/link/hkrpg_cn/official/android_default',
    OS: '',
    name: '崩坏星穹铁道',
  },
  WW: {
    CN: 'https://api.kurobbs.com/user/center/init',
    OS: '',
    name: '鸣潮',
  },
}
// 方便测试
// process.argv[2] = 'sr'
// process.argv[3] = 'cn'

// 根据命令行参数选择目标链接
let game = ''
switch (process.argv[2]) {
  case 'gi':
    game = 'GI'
    break
  case 'sr':
    game = 'SR'
    break
  case 'ww':
    game = 'WW'
    break
  default:
    console.error('不支持的游戏:', process.argv[2])
    process.exit(1)
}
const server = 'CN'

const targetUrl = ApiInfo[game][server]
const targetDir = `./${game}/Android/Game/${server}/`
const latestVerPath = `./Scripts/data/${game}/latest_Android_Game_${server}.json`

async function getAndroidGameVersion() {
  try {
    // 发送 GET 请求获取包体直链, 米哈游为 302 , 库洛为 json
    let rsp
    // 库洛取游戏信息现在要带上请求头 channelid
    if (game === 'WW') {
      rsp = await fetchWithRetry(targetUrl, {
        headers: {
          channelid: 2,
        },
      })
    } else {
      rsp = await fetchWithRetry(targetUrl)
    }
    if (!rsp.ok) {
      throw new Error(`请求失败: ${rsp.status} ${rsp.statusText}`)
    }

    // console.log(JSON.stringify(await rsp.json()))
    let jsonData = { link: null }
    if (game !== 'WW') {
      jsonData.link = await rsp.url
    } else {
      let kuroRsp = await rsp.json()
      if (kuroRsp?.code !== 200) {
        throw new Error(
          `Kuro Android API returned code ${kuroRsp?.code ?? 'missing'}`,
        )
      }
      jsonData.link = getWutheringWavesAndroidDownloadUrl(kuroRsp)
    }

    // 读取本地保存的数据
    let localData = {}
    try {
      const localDataContent = await fs.readFileSync(latestVerPath, 'utf-8')
      //console.log('读取本地数据:', localDataContent);
      localData = JSON.parse(localDataContent)
    } catch (error) {
      // 文件不存在或解析错误时，忽略错误
      console.error('读取本地数据失败:', error.message)
    }

    // 提取版本信息
    const remoteLink = jsonData.link

    console.log('本地最新 Game 版本:', localData.link)
    console.log('取到最新 Game 版本:', remoteLink)
    if (
      remoteLink === undefined ||
      remoteLink === '' ||
      remoteLink === null ||
      remoteLink === 'null' ||
      remoteLink === 'undefined'
    ) {
      console.error('最新版本数据获取失败, 程序退出...')
      process.exit(1)
    }

    // 构建文件名
    const fileName = (await getNowDate()) + '.json'
    //console.log('文件名:', fileName);

    // 比较版本并更新本地数据
    if (localData.link !== remoteLink) {
      console.log('数据有变化，正在更新...')
      // 写出JSON文件
      const outputFilePath = targetDir + fileName
      await fs.writeFileSync(
        outputFilePath,
        JSON.stringify(jsonData, null, 2) + '\n',
        'utf-8',
      )
      console.log('数据已写出到:', outputFilePath)

      // 更新本地数据
      localData.link = remoteLink

      // 写回本地保存的数据文件
      await push.pushAndroidGame(ApiInfo[game].name, server, remoteLink)
      await fs.writeFileSync(
        latestVerPath,
        JSON.stringify(localData, null, 2) + '\n',
        'utf-8',
      )

      console.log('通知已送达或进入重试队列，脚本版本数据已更新并保存成功。')
    } else {
      console.log('数据无变化，无需更新。')
    }
  } catch (error) {
    console.error('发生错误:', error.message)
    process.exitCode = 1
  }
}

// 写一个获取当前utc+8日期时间拼接成纯数字的方法
async function getNowDate() {
  let date = new Date()
  let year = date.getFullYear()
  let month = (date.getMonth() + 1).toString().padStart(2, '0')
  let day = date.getDate().toString().padStart(2, '0')
  let hour = date.getHours().toString().padStart(2, '0')
  let minute = date.getMinutes().toString().padStart(2, '0')
  let second = date.getSeconds().toString().padStart(2, '0')
  let nowDate = year + month + day + hour + minute + second
  return nowDate
}

// 执行函数
getAndroidGameVersion()
