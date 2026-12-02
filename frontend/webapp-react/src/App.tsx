import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { FilePreview } from './components/FilePreview/FilePreview'
import { LivePreview } from './components/FilePreview/previews/LivePreview'
import { RiserLayout } from './riser/RiserLayout'
import { SearchPage } from './riser/SearchPage'
import { CreatorPage } from './riser/CreatorPage'
import './App.css'

function App() {
  return (
    <BrowserRouter>
      <div className="app">
        <nav>
          {/* Docs · Live links hidden
          */}
        </nav>
        <Routes>
          <Route path="/docs" element={<FilePreview />} />
          <Route path="/riser" element={<RiserLayout />}>
            <Route index element={<SearchPage />} />
            <Route path="creator/:slug" element={<CreatorPage />} />
          </Route>
          <Route path="/live" element={<LivePreview />} />
          <Route path="*" element={<LivePreview />} />
        </Routes>
      </div>
    </BrowserRouter>
  )
}

export default App
