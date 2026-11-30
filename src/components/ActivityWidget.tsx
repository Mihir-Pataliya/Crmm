import { useState, useEffect } from 'react';
import { Mail, MousePointerClick, Send, PhoneCall, Briefcase } from 'lucide-react';
import { db, collection, onSnapshot, query, limit, where } from '../lib/firebase';
import InboxIntegrationModal from './InboxIntegrationModal';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';

interface Activity {
  id: string;
  type: 'email_open' | 'email_click' | 'email_sent' | 'call' | 'deal_created' | 'message';
  description: string;
  timestamp: string;
}

export default function ActivityWidget() {
  const { user } = useAuth();
  const { isAdmin, myTeamMemberIds } = useRole();
  const [activities, setActivities] = useState<Activity[]>([]);
  const [filterType, setFilterType] = useState('all');
  const [isInboxOpen, setIsInboxOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    
    let q;
    if (isAdmin && myTeamMemberIds.length > 0) {
      q = query(collection(db, 'activities'), where('userId', 'in', myTeamMemberIds.slice(0, 10)), limit(50));
    } else {
      q = query(collection(db, 'activities'), where('userId', '==', user.uid), limit(50));
    }
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const fetched = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Activity[];
      fetched.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      
      setActivities(fetched.slice(0, 10));
    });
    return () => unsubscribe();
  }, [user, isAdmin, myTeamMemberIds]);

  const filteredActivities = activities.filter(activity => {
    if (filterType === 'all') return true;
    if (filterType === 'email') return activity.type.startsWith('email');
    if (filterType === 'call') return activity.type === 'call';
    if (filterType === 'deal') return activity.type === 'deal_created';
    if (filterType === 'message') return activity.type === 'message';
    return true;
  });

  const getIcon = (type: string) => {
    switch (type) {
      case 'email_open': return <Mail size={16} className="text-teal-600" />;
      case 'email_click': return <MousePointerClick size={16} className="text-blue-600" />;
      case 'email_sent': return <Send size={16} className="text-gray-600" />;
      case 'call': return <PhoneCall size={16} className="text-orange-600" />;
      case 'deal_created': return <Briefcase size={16} className="text-purple-600" />;
      default: return <Mail size={16} className="text-gray-600" />;
    }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm flex flex-col h-[450px]">
      <div className="px-5 py-4 border-b border-gray-200 flex justify-between items-center">
        <h3 className="font-bold text-gray-900 text-lg">Activity Feed</h3>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="bg-transparent text-sm font-medium text-gray-600 focus:outline-none cursor-pointer border-none focus:ring-0"
        >
          <option value="all">All activity types</option>
          <option value="email">Emails</option>
          <option value="call">Calls</option>
          <option value="deal">Deals</option>
          <option value="message">Messages</option>
        </select>
      </div>
      
      <div className="flex-1 overflow-y-auto p-5">
        {filteredActivities.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center">
            <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center mb-4 border border-gray-100">
              <Mail className="text-gray-400" size={24} />
            </div>
            <h4 className="font-bold text-gray-900 mb-2">No activity found</h4>
            <p className="text-sm text-gray-500 mb-6 max-w-[250px]">
              {filterType === 'all' 
                ? 'Connect your inbox to see when contacts open your emails, click links, reply to conversations, and more.'
                : `No activity records match the selected type: ${filterType}.`}
            </p>
            {filterType === 'all' && (
              <button onClick={() => setIsInboxOpen(true)} className="bg-orange-500 hover:bg-orange-600 text-white px-5 py-2.5 rounded text-sm font-bold transition-colors">
                Connect your inbox
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {filteredActivities.map(activity => (
              <div key={activity.id} className="flex gap-4 group hover:bg-gray-50 p-3 -mx-3 rounded-xl transition-all cursor-default">
                <div className="mt-1 w-8 h-8 rounded-full bg-gray-50 flex items-center justify-center border border-gray-100 flex-shrink-0">
                  {getIcon(activity.type)}
                </div>
                <div>
                  <p className="text-sm text-gray-900">{activity.description}</p>
                  <p className="text-xs text-gray-500 mt-1">
                    {new Date(activity.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {isInboxOpen && <InboxIntegrationModal onClose={() => setIsInboxOpen(false)} />}
    </div>
  );
}
