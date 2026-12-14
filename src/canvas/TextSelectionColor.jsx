import React, { useEffect, useState } from 'react'
import { Mark } from '@tiptap/core'
import { DefaultStylePanel, DefaultStylePanelContent, getColorStyleItems, getFontStyleItems, tipTapDefaultExtensions, useEditor, useTranslation, useValue } from 'tldraw'

const textSizes = { s: 1.125, m: 1.5, l: 2.25, xl: 2.75 }
const fontLabels = { draw: '手写', sans: '无衬线', serif: '衬线', mono: '等宽' }
const colorLabels = { black: '黑色', grey: '灰色', red: '红色', 'light-red': '浅红色', orange: '橙色', yellow: '黄色', green: '绿色', 'light-green': '浅绿色', blue: '蓝色', 'light-blue': '浅蓝色', violet: '紫色', 'light-violet': '浅紫色' }

function textMark(name, key, valid, style) {
  const attribute = 'data-lotus-text-' + key
  return Mark.create({
    name,
    addAttributes() {
      return { [key]: {
        default: null,
        parseHTML: element => {
          const value = element.getAttribute(attribute)
          return valid(value) ? value : null
        },
        renderHTML: attributes => {
          const value = attributes[key]
          return valid(value) ? { [attribute]: value, style: style(value) } : {}
        },
      } }
    },
    parseHTML() { return [{ tag: 'span[' + attribute + ']' }] },
    renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0] },
  })
}

// Keep the existing color mark so documents saved by earlier releases still render.
const SelectionColor = textMark('lotusTextColor', 'color', value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), value => 'color: ' + value)
const SelectionSize = textMark('lotusTextSize', 'size', value => typeof value === 'string' && /^(?:[1-9]\d?|1\d\d)(?:\.\d{1,2})?$/.test(value), value => `font-size: ${value}px; line-height: 1.35`)
const SelectionFont = textMark('lotusTextFont', 'font', value => Object.hasOwn(fontLabels, value), value => `font-family: var(--tl-font-${value})`)

export const canvasTextOptions = { text: { tipTapConfig: { extensions: [...tipTapDefaultExtensions, SelectionColor, SelectionSize, SelectionFont] } } }

export function CanvasStylePanel(props) {
  const editor = useEditor()
  const msg = useTranslation()
  const theme = useValue('canvas text theme', () => editor.getCurrentTheme(), [editor])
  const mode = useValue('canvas color mode', () => editor.getColorMode(), [editor])
  const textEditor = useValue('active rich text editor', () => editor.getRichTextEditor(), [editor])
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!textEditor) return
    const update = () => refresh(value => value + 1)
    textEditor.on('transaction', update)
    return () => { textEditor.off('transaction', update) }
  }, [textEditor])
  const selected = textEditor && !textEditor.isDestroyed && !textEditor.state.selection.empty
  if (!selected) return <DefaultStylePanel {...props} />

  const apply = (mark, attrs) => {
    if (textEditor.isDestroyed || textEditor.state.selection.empty) return
    const command = textEditor.chain().focus()
    if (attrs) command.setMark(mark.name, attrs).run()
    else command.unsetMark(mark.name).run()
  }
  const palette = theme.colors[mode]
  return <DefaultStylePanel {...props}>
    <div className="canvas-selection-styles">
      <section className="canvas-text-colors" aria-label="选中文字颜色">
        <span>选中文字颜色</span>
        <div className="canvas-text-swatches">
          {getColorStyleItems(palette).map(({ value }) => {
            const label = colorLabels[value] || msg('color-style.' + value)
            const color = palette[value].solid
            return <button type="button" key={value} title={label} aria-label={label}
            aria-pressed={textEditor.isActive(SelectionColor.name, { color })} style={{ '--swatch': color }}
            onPointerDown={event => event.preventDefault()} onClick={() => apply(SelectionColor, { color })} />
          })}
        </div>
        <button type="button" className="btn sm" onPointerDown={event => event.preventDefault()} onClick={() => apply(SelectionColor)}>恢复默认颜色</button>
      </section>
      <section className="canvas-text-colors" aria-label="选中文字大小">
        <span>大小</span>
        <div className="canvas-text-options">
          {Object.entries(textSizes).map(([key, multiplier]) => {
            const size = String(Number((theme.fontSize * multiplier).toFixed(2)))
            return <button type="button" key={key} aria-pressed={textEditor.isActive(SelectionSize.name, { size })}
              onPointerDown={event => event.preventDefault()} onClick={() => apply(SelectionSize, { size })}>{key.toUpperCase()}</button>
          })}
        </div>
        <button type="button" className="btn sm" onPointerDown={event => event.preventDefault()} onClick={() => apply(SelectionSize)}>恢复默认大小</button>
      </section>
      <section className="canvas-text-colors" aria-label="选中文字字体">
        <span>字体</span>
        <div className="canvas-text-options">
          {getFontStyleItems(theme).filter(({ value }) => Object.hasOwn(fontLabels, value)).map(({ value: font }) => <button type="button" key={font}
            aria-pressed={textEditor.isActive(SelectionFont.name, { font })} onPointerDown={event => event.preventDefault()}
            onClick={() => apply(SelectionFont, { font })}>{fontLabels[font]}</button>)}
        </div>
        <button type="button" className="btn sm" onPointerDown={event => event.preventDefault()} onClick={() => apply(SelectionFont)}>恢复默认字体</button>
      </section>
      {props.children ?? <DefaultStylePanelContent />}
    </div>
  </DefaultStylePanel>
}
