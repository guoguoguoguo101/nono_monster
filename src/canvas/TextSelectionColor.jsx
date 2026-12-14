import React, { useEffect, useState } from 'react'
import { Mark } from '@tiptap/core'
import { DefaultStylePanel, DefaultStylePanelContent, tipTapDefaultExtensions, useEditor, useValue } from 'tldraw'

const colors = [
  ['黑色', '#202124'], ['灰色', '#626975'], ['红色', '#c62932'], ['橙色', '#b95413'],
  ['黄色', '#8a6800'], ['绿色', '#23784b'], ['蓝色', '#255ac4'], ['紫色', '#783db3'],
]
const validColor = value => colors.some(([, color]) => color === value)
const SelectionColor = Mark.create({
  name: 'lotusTextColor',
  addAttributes() {
    return { color: {
      default: null,
      parseHTML: element => {
        const value = element.getAttribute('data-lotus-text-color')
        return validColor(value) ? value : null
      },
      renderHTML: ({ color }) => validColor(color) ? { 'data-lotus-text-color': color, style: 'color: ' + color } : {},
    } }
  },
  parseHTML() { return [{ tag: 'span[data-lotus-text-color]' }] },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0] },
})

export const canvasTextOptions = { text: { tipTapConfig: { extensions: [...tipTapDefaultExtensions, SelectionColor] } } }

export function CanvasStylePanel(props) {
  const editor = useEditor()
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

  const apply = color => {
    if (textEditor.isDestroyed || textEditor.state.selection.empty) return
    const command = textEditor.chain().focus()
    if (color) command.setMark(SelectionColor.name, { color }).run()
    else command.unsetMark(SelectionColor.name).run()
  }
  return <DefaultStylePanel {...props}>
    <div className="canvas-selection-styles">
      <section className="canvas-text-colors" aria-label="选中文字颜色">
        <span>选中文字颜色</span>
        <div className="canvas-text-swatches">
          {colors.map(([label, color]) => <button type="button" key={color} title={label} aria-label={label}
            aria-pressed={textEditor.isActive(SelectionColor.name, { color })} style={{ '--swatch': color }}
            onPointerDown={event => event.preventDefault()} onClick={() => apply(color)} />)}
        </div>
        <button type="button" className="btn sm" onPointerDown={event => event.preventDefault()} onClick={() => apply(null)}>恢复默认颜色</button>
      </section>
      {props.children ?? <DefaultStylePanelContent />}
    </div>
  </DefaultStylePanel>
}
