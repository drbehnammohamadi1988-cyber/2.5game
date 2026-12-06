import { CisternScene } from './components/CisternScene';
import { InspectorHUD } from './components/InspectorHUD';

export function App() {
  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#1c2733]">
      <CisternScene />
      <InspectorHUD />
    </main>
  );
}

export default App;
