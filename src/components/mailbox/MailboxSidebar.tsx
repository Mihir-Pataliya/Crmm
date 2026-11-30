import { Folder, Inbox, Send, Archive, Trash2, FileEdit, AlertCircle } from 'lucide-react';

interface MailboxSidebarProps {
  folders: any[];
  activeFolderId: string;
  onSelectFolder: (folderId: string) => void;
  onCompose: () => void;
  unreadCounts: Record<string, number>;
}

export default function MailboxSidebar({ folders, activeFolderId, onSelectFolder, onCompose }: MailboxSidebarProps) {
  
  // Helper to map Outlook folder names to nice icons
  const getFolderIcon = (name: string, isActive: boolean) => {
    const iconClass = isActive ? "text-blue-600" : "text-gray-400";
    const n = name.toLowerCase();
    
    if (n === 'inbox') return <Inbox size={18} className={iconClass} />;
    if (n === 'sent items') return <Send size={18} className={iconClass} />;
    if (n === 'drafts') return <FileEdit size={18} className={iconClass} />;
    if (n === 'deleted items') return <Trash2 size={18} className={iconClass} />;
    if (n === 'archive') return <Archive size={18} className={iconClass} />;
    if (n === 'junk email') return <AlertCircle size={18} className={iconClass} />;
    
    return <Folder size={18} className={iconClass} />;
  };

  // Sort folders to put common ones first
  const order = ['Inbox', 'Sent Items', 'Drafts', 'Deleted Items', 'Archive', 'Junk Email'];
  const sortedFolders = [...folders].sort((a, b) => {
    const aIdx = order.indexOf(a.displayName);
    const bIdx = order.indexOf(b.displayName);
    if (aIdx === -1 && bIdx === -1) return a.displayName.localeCompare(b.displayName);
    if (aIdx === -1) return 1;
    if (bIdx === -1) return -1;
    return aIdx - bIdx;
  });

  return (
    <div className="w-[180px] xl:w-[220px] shrink-0 border-r border-slate-100 p-4 xl:p-5 flex flex-col gap-1.5 bg-slate-50/20 overflow-y-auto">
      <button 
        onClick={onCompose}
        className="w-full bg-gradient-to-br from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white py-2.5 px-4 rounded-xl shadow-md shadow-indigo-600/10 text-sm font-bold transition-all mb-6 flex items-center justify-center gap-2 hover:scale-[1.02] active:scale-[0.98] duration-200"
      >
        <FileEdit size={15} /> Compose
      </button>
      
      <div className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-2 px-2 mt-2">Folders</div>
      
      {sortedFolders.map(folder => {
        const isActive = activeFolderId === folder.id;
        const unread = folder.unreadItemCount > 0 ? folder.unreadItemCount : 0;
        
        return (
          <button 
            key={folder.id}
            onClick={() => onSelectFolder(folder.id)}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-all duration-200 ${
              isActive 
                ? 'bg-indigo-600 text-white font-bold shadow-md shadow-indigo-600/20' 
                : 'text-slate-600 hover:bg-slate-50 font-semibold'
            }`}
          >
            <div style={{ color: isActive ? '#ffffff' : '#9ca3af' }}>
               {getFolderIcon(folder.displayName, isActive)}
            </div>
            <span className="truncate">{folder.displayName}</span>
            
            {unread > 0 && (
              <span className={`ml-auto text-[10px] font-extrabold py-0.5 px-2.5 rounded-full relative flex items-center justify-center ${
                isActive ? 'bg-white/20 text-white' : 'bg-rose-50 text-rose-600 border border-rose-100'
              }`}>
                {!isActive && (
                  <span className="absolute -inset-px rounded-full bg-rose-400 animate-ping opacity-25" />
                )}
                {unread}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
