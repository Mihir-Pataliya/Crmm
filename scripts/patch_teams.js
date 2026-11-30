const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, 'src/pages/TeamsHub.tsx');
let content = fs.readFileSync(file, 'utf8');

// 1. Add JitsiSpinner component before the TeamsHub function
if (!content.includes('JitsiSpinner')) {
  const spinnerComponent = `
const JitsiSpinner = () => (
  <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center bg-[#0a0a0a]">
    <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-indigo-500 mb-4"></div>
    <p className="text-slate-300 font-medium animate-pulse">Establishing Secure Connection...</p>
  </div>
);

export default function TeamsHub() {`;
  content = content.replace('export default function TeamsHub() {', spinnerComponent);
}

// 2. Change domain back to jitsi.riot.im (cleaner than systemli) and add spinner and config
const jitsiConfig = `            domain="jitsi.riot.im"
            spinner={JitsiSpinner}
            roomName={`;

content = content.replace(/domain="meet\.systemli\.org"\s+roomName=\{/g, jitsiConfig);

// 3. Add toolbarButtons to configOverwrite to remove 'invite'
const toolbarButtons = `toolbarButtons: [
                    'camera', 'chat', 'desktop', 'download',
                    'fullscreen', 'hangup', 'microphone',
                    'mute-everyone', 'mute-video-everyone', 'participants-pane', 'profile',
                    'raisehand', 'security', 'select-background', 'settings',
                    'shareaudio', 'sharevideo', 'sharedvideo', 'shortcuts', 'stats',
                    'tileview', 'toggle-camera', 'videoquality'
                ],`;

// We have two configOverwrite blocks, one for 1-on-1, one for group
content = content.replace(/configOverwrite=\{\{/g, 'configOverwrite={{\n                ' + toolbarButtons);

fs.writeFileSync(file, content);
console.log('Patched TeamsHub.tsx');
