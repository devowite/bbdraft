import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Home from './pages/Home'
import Create from './pages/Create'
import Room from './pages/Room'
import { ToastHost } from './components/ui'
import './styles.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ToastHost>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/create" element={<Create />} />
          <Route path="/d/:code" element={<Room />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </BrowserRouter>
    </ToastHost>
  </React.StrictMode>
)
