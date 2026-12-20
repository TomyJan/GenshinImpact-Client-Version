export function getWutheringWavesAndroidDownloadUrl(response) {
  const centerInfo = response?.data?.gameEnterInfo?.game3CenterInfo
  const urls = centerInfo?.downLoadUrl ?? centerInfo?.downloadContent?.urls
  const downloadUrl = Array.isArray(urls) ? urls[0] : undefined

  if (typeof downloadUrl !== 'string' || !downloadUrl.trim()) {
    throw new Error(
      'Wuthering Waves Android download URL is missing from the response',
    )
  }

  return downloadUrl
}
