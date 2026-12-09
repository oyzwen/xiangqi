import { useEffect } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Home } from './pages/Home';
import { CustomEndgame } from './pages/CustomEndgame';
import { AiGame } from './pages/AiGame';
import { Lobby } from './pages/Lobby';
import { Room } from './pages/Room';
import { Puzzles } from './pages/Puzzles';
import { Profile } from './pages/Profile';
import { Records } from './pages/Records';
import { Replay } from './pages/Replay';
import { EngineProvider } from './components/EngineLoader';
import { refreshMe, useAuth } from './lib/api';

export function App() {
  const token = useAuth((state) => state.token);
  const guest = useAuth((state) => state.user?.guest);

  useEffect(() => {
    if (token && !guest) void refreshMe().catch(() => {});
  }, [token, guest]);

  useEffect(() => {
    void document.fonts?.load('400 20px "FandolKai Puzzles"').catch(() => {});
    void document.fonts?.load('400 20px "FandolHei Digits"').catch(() => {});
  }, []);

  return (
    <EngineProvider>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/custom" element={<CustomEndgame />} />
        <Route path="/ai" element={<AiGame />} />
        <Route path="/lobby" element={<Lobby />} />
        <Route path="/room/:id" element={<Room />} />
        <Route path="/puzzles" element={<Puzzles />} />
        <Route path="/puzzles/:id" element={<Puzzles />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/records" element={<Records />} />
        <Route path="/replay/:source/:id" element={<Replay />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </EngineProvider>
  );
}
