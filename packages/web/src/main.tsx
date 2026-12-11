import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/source-serif-4'
import '@fontsource-variable/source-serif-4/wght-italic.css'
import '@fontsource-variable/jetbrains-mono'
import './board/board.css'
import './nbw.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div className="nbw">
      <App />
    </div>
  </StrictMode>,
)
