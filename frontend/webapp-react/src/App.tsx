import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom'
import { FilePreview } from './components/FilePreview/FilePreview'
import { LivePreview } from './components/FilePreview/previews/LivePreview'
import './App.css'

function App() {
  return (
    <BrowserRouter>
      <div className="app">
        <nav>
          {/* <NavLink to="/docs">Docs</NavLink>
          <NavLink to="/live">Live</NavLink> */}
        </nav>
        <Routes>
          <Route path="/docs" element={<FilePreview />} />
          <Route path="/live" element={<LivePreview />} />
          <Route path="*" element={<LivePreview />} />
        </Routes>
      </div>
    </BrowserRouter>
  )
}

export default App
