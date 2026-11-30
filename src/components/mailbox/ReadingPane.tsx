import { Mail, Reply, Forward, Trash2, Archive, MoreHorizontal, RefreshCw } from 'lucide-react';

interface ReadingPaneProps {
  message: any;
  fullMessage: any;
  loading: boolean;
  onReply: (message: any) => void;
  onForward: (message: any) => void;
  onDelete: (messageId: string) => void;
  onArchive: (messageId: string) => void;
}

export default function ReadingPane({ message, fullMessage, loading, onReply, onForward, onDelete, onArchive }: ReadingPaneProps) {
  
  if (!message) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center h-full text-slate-400 space-y-4 bg-slate-50/10 animate-card-fade">
        <div className="w-16 h-16 bg-slate-50 text-slate-350 rounded-2xl flex items-center justify-center mb-2 border border-slate-100 shadow-inner">
          <Mail size={28} />
        </div>
        <p className="text-sm font-bold text-slate-500">Select an item to read</p>
      </div>
    );
  }

  const senderName = message.sender?.emailAddress?.name || message.sender?.emailAddress?.address || 'Unknown';
  const senderEmail = message.sender?.emailAddress?.address || '';
  
  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleString([], { 
      weekday: 'long', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' 
    });
  };

  const injectStyles = (html: string) => {
    if (!html) return '';
    const style = `<style>
      body { margin: 0 !important; padding: 24px !important; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important; word-wrap: break-word !important; }
      img { max-width: 100% !important; height: auto !important; }
    </style>`;
    if (html.includes('</head>')) return html.replace('</head>', `${style}</head>`);
    if (html.includes('<body>')) return html.replace('<body>', `<body>${style}`);
    return `${style}${html}`;
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-white animate-card-fade">
      {/* Action Toolbar */}
      <div className="px-6 py-3 border-b border-slate-100 flex items-center gap-1.5 bg-slate-50/25 shrink-0">
        <button 
          onClick={() => onReply(message)}
          className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-indigo-600 hover:bg-indigo-50/50 rounded-xl transition-all"
        >
          <Reply size={14} /> Reply
        </button>
        <button 
          onClick={() => onForward(message)}
          className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-indigo-600 hover:bg-indigo-50/50 rounded-xl transition-all"
        >
          <Forward size={14} /> Forward
        </button>
        <div className="w-px h-5 bg-slate-200 mx-1.5" />
        <button 
          onClick={() => onArchive(message.id)}
          className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-indigo-600 hover:bg-indigo-50/50 rounded-xl transition-all"
        >
          <Archive size={14} /> Archive
        </button>
        <button 
          onClick={() => onDelete(message.id)}
          className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-all"
        >
          <Trash2 size={14} /> Delete
        </button>
        <div className="ml-auto">
          <button className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors">
            <MoreHorizontal size={16} />
          </button>
        </div>
      </div>

      {/* Email Content Header */}
      <div className="px-8 py-7 border-b border-slate-100 shrink-0 bg-white">
        <h1 className="text-[20px] font-black text-slate-900 mb-5 leading-tight break-words tracking-tight">
          {message.subject || '(No subject)'}
        </h1>
        
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 shrink-0 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center font-black text-lg border border-indigo-100/50 shadow-sm">
              {senderName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex flex-col justify-center">
              <div className="flex items-center gap-2 min-w-0 leading-tight">
                <span className="font-bold text-slate-950 truncate text-[14px]">{senderName}</span>
                <span className="text-[12px] text-slate-400 truncate font-semibold">&lt;{senderEmail}&gt;</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1 truncate font-medium">
                To: {message.toRecipients?.map((r: any) => r.emailAddress.name || r.emailAddress.address).join(', ') || 'Me'}
              </div>
            </div>
          </div>
          <div className="text-[11px] text-slate-400 font-bold shrink-0 whitespace-nowrap mt-1">
            {formatDate(message.receivedDateTime)}
          </div>
        </div>
      </div>

      {/* Email Body */}
      <div className="flex-1 bg-white relative">
        {loading ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 space-y-3">
            <RefreshCw size={20} className="animate-spin text-indigo-500" />
            <p className="text-xs font-semibold text-slate-500">Loading full message...</p>
          </div>
        ) : fullMessage?.body?.content ? (
          <iframe 
            srcDoc={injectStyles(fullMessage.body.content)}
            className="w-full h-full border-0 absolute inset-0"
            sandbox="allow-popups"
            referrerPolicy="no-referrer"
            title="Email Content"
          />
        ) : (
          <div className="p-6 h-full overflow-y-auto">
            <p className="text-slate-700 whitespace-pre-wrap font-sans text-sm">{message.bodyPreview}</p>
          </div>
        )}
      </div>
    </div>
  );
}
