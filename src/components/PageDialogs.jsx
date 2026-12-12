import React, { createContext, useContext, useRef, useState } from 'react'
import { Modal } from './ui.jsx'

const Context = createContext(null)
export const usePageDialogs = () => useContext(Context)
export function PageDialogsProvider({ children }) {
  const [dialog, setDialog] = useState(null), [value, setValue] = useState(''), resolve = useRef(null)
  const open = options => new Promise(done => {
    resolve.current?.(false); resolve.current = done; setValue(options.defaultValue || ''); setDialog(options)
  })
  const finish = result => { const done = resolve.current; resolve.current = null; setDialog(null); done?.(result) }
  return <Context.Provider value={{ confirm: open, prompt: options => open({ ...options, input: true }) }}>
    {children}
    {dialog && <Modal className="page-dialog" width={480} onClose={() => finish(dialog.input ? null : false)}>
      <section data-page-dialog="true" role="alertdialog" aria-modal="true" aria-labelledby="page-dialog-title">
        <div className="modal-head"><h3 id="page-dialog-title">{dialog.title || '确认操作'}</h3></div>
        <div className="modal-body"><p className="dialog-description">{dialog.description}</p>{dialog.children}
          {dialog.input && <input autoFocus className="input" aria-label={dialog.label || dialog.title} value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) finish(value) }} />}
        </div>
        <div className="modal-foot"><button autoFocus={!dialog.input} className="btn" onClick={() => finish(dialog.input ? null : false)}>取消</button><button className={'btn ' + (dialog.danger ? 'danger' : 'primary')} onClick={() => finish(dialog.input ? value : true)}>{dialog.confirmText || '确认'}</button></div>
      </section>
    </Modal>}
  </Context.Provider>
}
