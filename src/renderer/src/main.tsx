import type { SavedFormula } from '@shared/utils/formula'
import { installLibrary, prepareLibrary } from '@shared/utils/formula-library'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles/globals.css'

// 恢复指标实例前先注册自定义公式，否则参数和副窗布局会被过滤。
void window.api.getFormulas()
  .then((items: SavedFormula[]) => installLibrary(prepareLibrary(items, true)))
  .catch((error: unknown) => console.error('加载自定义指标失败', error))
  .finally(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    )
  })
