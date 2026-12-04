import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { SpaceBackground } from './components/SpaceBackground';
import { HomePage } from './pages/HomePage';
import { AdminPage } from './pages/AdminPage';
import { PresenterPage } from './pages/PresenterPage';
import { JoinPage } from './pages/JoinPage';

export default function App() {
  return (
    <BrowserRouter>
      <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-transparent text-zinc-100">
        <SpaceBackground />
        <div className="relative z-10 bg-transparent">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/admin/present/:batchId" element={<PresenterPage />} />
            <Route path="/join" element={<JoinPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </div>
    </BrowserRouter>
  );
}
