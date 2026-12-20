export function unwrapWutheringWavesGrayResponse(response) {
  if (response?.code === -2 || response?.code === -3) return null
  if (
    (response?.code !== undefined && response.code !== 200) ||
    !response?.data
  ) {
    throw new Error(
      `Kuro gray API returned code ${response?.code ?? 'missing'}: ${response?.msg ?? 'missing data'}`,
    )
  }
  return response.data
}
