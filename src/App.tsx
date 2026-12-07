import { LocomotionHUD } from './components/LocomotionHUD';
import { LocomotionScene } from './components/LocomotionScene';

export function App() {
  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#141c24]">
      <LocomotionScene />
      <LocomotionHUD />
    </main>
  );
}

export default App;
