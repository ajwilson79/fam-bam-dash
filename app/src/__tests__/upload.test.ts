import { describe, it, expect } from 'vitest'
import { fitWithin, jpegName } from '../upload/resize'

describe('fitWithin', () => {
  it('scales the longer edge down to the limit, keeping the aspect ratio', () => {
    expect(fitWithin(4032, 3024, 2560)).toEqual({ width: 2560, height: 1920 })
    expect(fitWithin(3024, 4032, 2560)).toEqual({ width: 1920, height: 2560 })
  })

  it('never enlarges', () => {
    expect(fitWithin(800, 600, 2560)).toEqual({ width: 800, height: 600 })
  })
})

describe('jpegName', () => {
  it('swaps the extension for .jpg', () => {
    expect(jpegName('IMG_0001.HEIC')).toBe('IMG_0001.jpg')
    expect(jpegName('image')).toBe('image.jpg')
    expect(jpegName('')).toBe('photo.jpg')
  })
})
