import { Paperclip, Inbox, RefreshCw } from 'lucide-react';

interface EmailListProps {
  messages: any[];
  loading: boolean;
  activeMessageId: string | null;
  onSelectMessage: (message: any) => void;
  contactsMap?: Record<string, string>;
  hasMore?: boolean;
  onLoadMore?: () => void;
}

export default function EmailList({ messages, loading, activeMessageId, onSelectMessage, contactsMap = {}, hasMore = false, onLoadMore }: EmailListProps) {
  
  const getInitials = (name: string) => {
    if (!name) return '?';
    return name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
  };

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  if (loading && messages.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center h-full text-gray-400 space-y-4 bg-white border-r border-gray-100">
        <RefreshCw size={24} className="animate-spin text-blue-500" />
        <p className="text-sm font-medium text-gray-500">Loading messages...</p>
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center h-full text-gray-400 space-y-3 bg-white border-r border-gray-100">
        <Inbox size={32} className="opacity-50" />
        <p className="text-sm font-medium">No messages found.</p>
      </div>
    );
  }

  return (
    <div className="w-[300px] xl:w-[380px] shrink-0 overflow-y-auto bg-slate-50/10 border-r border-slate-100 flex flex-col p-3 gap-2.5 custom-scrollbar">
      {messages.map((msg) => {
        const rawEmail = msg.sender?.emailAddress?.address || '';
        const lowerEmail = rawEmail.toLowerCase();
        const contactName = contactsMap[lowerEmail];
        const senderName = contactName || msg.sender?.emailAddress?.name || rawEmail || 'Unknown';
        const isUnread = !msg.isRead;
        const isActive = activeMessageId === msg.id;
        
        return (
          <div 
            key={msg.id} 
            onClick={() => onSelectMessage(msg)}
            style={{ willChange: 'transform, opacity' }}
            className={`flex items-start gap-3 p-4 cursor-pointer transition-all duration-255 rounded-2xl border hover:scale-[1.01] ${
              isActive 
                ? 'bg-white border-orange-500 shadow-md shadow-orange-500/10' 
                : isUnread 
                  ? 'bg-white border-slate-100 shadow-sm hover:border-slate-250' 
                  : 'bg-transparent border-transparent hover:bg-white/80 hover:shadow-sm hover:border-slate-200/50'
            }`}
          >
            <div className={`w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-black flex-shrink-0 border ${
              isActive ? 'bg-orange-50 text-orange-600 border-orange-100' : isUnread ? 'bg-indigo-50 text-indigo-600 border-indigo-100' : 'bg-slate-100 text-slate-500 border-slate-200/60'
            }`}>
              {getInitials(senderName)}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between mb-1">
                <span className={`text-[13px] truncate mr-2 ${isActive || isUnread ? 'font-black text-slate-900' : 'font-bold text-slate-600'}`}>
                  {senderName}
                </span>
                <span className={`text-[11px] whitespace-nowrap flex-shrink-0 font-bold ${isActive ? 'text-orange-500' : isUnread ? 'text-indigo-500' : 'text-slate-400'}`}>
                  {formatDate(msg.receivedDateTime)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className={`text-xs truncate flex-1 ${isActive || isUnread ? 'font-bold text-slate-800' : 'font-semibold text-slate-500'}`}>
                  {msg.subject || '(No subject)'}
                </span>
                {msg.hasAttachments && (
                  <Paperclip size={12} className="text-slate-400 flex-shrink-0" />
                )}
              </div>
              <p className="text-[11.5px] truncate text-slate-400 font-medium">
                {msg.bodyPreview}
              </p>
            </div>
          </div>
        );
      })}
      
      {hasMore && messages.length > 0 && (
        <div className="p-4 flex justify-center">
          <button
            onClick={onLoadMore}
            disabled={loading}
            className="text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-100/50 px-5 py-2.5 rounded-xl transition-all flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <RefreshCw size={14} className="animate-spin" /> : 'Load More'}
          </button>
        </div>
      )}
    </div>
  );
}
