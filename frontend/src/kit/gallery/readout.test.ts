import { describe, expect, it } from 'vitest'
import { readStyle, typeRoles } from './readout'

function el(style: string, html = ''): HTMLElement {
  const d = document.createElement('div')
  d.setAttribute('style', style)
  d.innerHTML = html
  document.body.appendChild(d)
  return d
}

describe('readStyle', () => {
  it('reads size/line weight, padding, radius, border, ink and fill', () => {
    const e = el(
      'font-size:13.5px;line-height:18px;font-weight:600;padding:4px 8px;border-radius:6px;border:1px solid rgb(1, 2, 3);color:rgb(4, 5, 6);background-color:rgb(7, 8, 9)'
    )
    const r = readStyle(e)
    expect(r.font).toBe('13.5/18 600')
    expect(r.padding).toBe('4 8 4 8')
    expect(r.radius).toBe('6')
    expect(r.border).toBe('1 solid rgb(1, 2, 3)')
    expect(r.ink).toBe('rgb(4, 5, 6)')
    expect(r.fill).toBe('rgb(7, 8, 9)')
  })

  it('collapses equal sides and reports no border as none', () => {
    const r = readStyle(el('padding:4px;border-radius:2px;border:0 solid red'))
    expect(r.padding).toBe('4')
    expect(r.radius).toBe('2')
    expect(r.border).toBe('none')
  })
})

describe('typeRoles', () => {
  it('lists each text role once, in document order', () => {
    const root = el(
      'font-size:10px;line-height:12px;font-weight:400',
      '<span style="font-size:14px;line-height:20px;font-weight:600">A</span>' +
        '<span style="font-size:10px;line-height:12px;font-weight:400">B</span>' +
        '<span style="font-size:14px;line-height:20px;font-weight:600">C</span>' +
        '<i style="font-size:99px"> </i>'
    )
    expect(typeRoles(root)).toEqual(['14/20 600', '10/12 400'])
  })
})
