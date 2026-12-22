import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { moveAcTransitCard } from './lib/moveAcTransit'
import { registerServiceWorker } from './lib/push'

/** For push notifications only (see public/sw.js); a no-op where push isn't available. */
registerServiceWorker()
moveAcTransitCard()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
