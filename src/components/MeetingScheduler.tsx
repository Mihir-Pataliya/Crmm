import { useState } from 'react';
import { Calendar, Video, Loader2 } from 'lucide-react';
import { integrationService, getValidMicrosoftToken, createMicrosoftTeamsMeeting, createGoogleMeetMeeting } from '../lib/integrations';
import { db, collection, addDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';

interface MeetingSchedulerProps {
  contactId?: string;
  contactEmail?: string;
  contactName?: string;
  onScheduled?: () => void;
}

export default function MeetingScheduler({ contactId, contactEmail, contactName, onScheduled }: MeetingSchedulerProps) {
  const { user } = useAuth();
  
  const [subject, setSubject] = useState(contactName ? `Meeting with ${contactName}` : 'New Meeting');
  const [attendeeEmail, setAttendeeEmail] = useState(contactEmail || '');
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [time, setTime] = useState('09:00');
  const [duration, setDuration] = useState('30'); // minutes
  
  const [isMsConnected] = useState(() => {
    const acc = integrationService.getAccount('microsoft');
    return !!acc;
  });
  const [msAccountEmail] = useState(() => {
    const acc = integrationService.getAccount('microsoft');
    return acc ? acc.email : '';
  });
  const [isGoogleConnected] = useState(() => {
    const acc = integrationService.getAccount('google');
    return !!acc;
  });
  const [googleAccountEmail] = useState(() => {
    const acc = integrationService.getAccount('google');
    return acc ? acc.email : '';
  });
  
  const [provider, setProvider] = useState<'teams' | 'google_meet' | 'manual'>(() => {
    const msAcc = integrationService.getAccount('microsoft');
    if (msAcc) return 'teams';
    const googleAcc = integrationService.getAccount('google');
    if (googleAcc) return 'google_meet';
    return 'manual';
  });
  
  const [loading, setLoading] = useState(false);

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !date || !time) return;

    setLoading(true);

    try {
      let meetLink = '';
      let meetingId = '';
      let providerLabel = 'manual';

      const startDateTime = new Date(`${date}T${time}`).toISOString();
      const endDateTime = new Date(new Date(`${date}T${time}`).getTime() + parseInt(duration) * 60000).toISOString();

      if (provider === 'teams' && isMsConnected) {
        providerLabel = 'microsoft_teams';
        const token = await getValidMicrosoftToken(msAccountEmail);
        if (!token) throw new Error('Microsoft session expired. Please reconnect in the App Marketplace.');
        
        const meetRes = await createMicrosoftTeamsMeeting(
          token,
          subject,
          startDateTime,
          endDateTime,
          [attendeeEmail]
        );

        if (meetRes && meetRes.onlineMeeting && meetRes.onlineMeeting.joinUrl) {
          meetLink = meetRes.onlineMeeting.joinUrl;
          meetingId = meetRes.id; // Event ID
          toast.success('Teams Meeting generated successfully!');
        } else {
          toast.error('Failed to parse Teams meeting link from Microsoft response.');
        }
      } else if (provider === 'google_meet' && isGoogleConnected) {
        providerLabel = 'google_meet';
        const googleAcc = integrationService.getAccount('google');
        if (!googleAcc) throw new Error('Google Workspace session expired. Please reconnect in the App Marketplace.');
        
        const meetRes = await createGoogleMeetMeeting(
          googleAcc.accessToken,
          subject,
          startDateTime,
          endDateTime,
          [attendeeEmail]
        );

        const videoEntryPoint = meetRes.conferenceData?.entryPoints?.find((ep: any) => ep.entryPointType === 'video');
        if (videoEntryPoint && videoEntryPoint.uri) {
          meetLink = videoEntryPoint.uri;
          meetingId = meetRes.id; // Event ID
          toast.success('Google Meet meeting generated successfully!');
        } else {
          toast.error('Failed to parse Google Meet link from response.');
        }
      }

      // Save to Timeline (Firebase)
      await addDoc(collection(db, 'activities'), {
        type: 'meeting',
        contactId: contactId || 'global',
        attendeeEmail,
        subject,
        startTime: startDateTime,
        endTime: endDateTime,
        duration: parseInt(duration),
        meetLink,
        eventId: meetingId,
        provider: providerLabel,
        userId: user?.uid,
        userName: user?.displayName || user?.email || 'Team Member',
        timestamp: new Date().toISOString()
      });

      if (provider === 'manual') {
        toast.success('Meeting scheduled successfully!');
      }

      // Add notification
      if (user) {
        await addDoc(collection(db, 'notifications'), {
          userId: user.uid,
          title: 'Meeting Scheduled',
          body: `Meeting "${subject}" scheduled with ${attendeeEmail}`,
          type: 'meeting',
          status: 'unread',
          timestamp: new Date().toISOString(),
          actionUrl: '/meetings'
        });
      }
      
      // Reset form (keep date/time for convenience or clear it)
      setSubject(contactName ? `Meeting with ${contactName}` : 'New Meeting');
      if (!contactEmail) setAttendeeEmail('');
      if (onScheduled) onScheduled();
      
    } catch (err: unknown) {
      console.error('Scheduling error:', err);
      const errorMessage = err instanceof Error ? err.message : 'Failed to schedule meeting';
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
      <h3 className="font-bold text-gray-900 mb-5 flex items-center gap-2">
        <Calendar size={18} className="text-[#5b5fc7]" />
        Schedule Meeting
      </h3>
      
      <form onSubmit={handleSchedule} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-gray-700 mb-1.5">Subject</label>
          <input
            type="text"
            required
            value={subject}
            onChange={e => setSubject(e.target.value)}
            className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20 focus:border-[#5b5fc7]"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-gray-700 mb-1.5">Attendee Email</label>
          <input
            type="email"
            required
            value={attendeeEmail}
            onChange={e => setAttendeeEmail(e.target.value)}
            disabled={!!contactEmail}
            className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20 focus:border-[#5b5fc7] disabled:opacity-60"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1.5">Date</label>
            <input
              type="date"
              required
              value={date}
              onChange={e => setDate(e.target.value)}
              className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Time</label>
              <input
                type="time"
                required
                value={time}
                onChange={e => setTime(e.target.value)}
                className="w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Duration</label>
              <select
                value={duration}
                onChange={e => setDuration(e.target.value)}
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20"
              >
                <option value="15">15 min</option>
                <option value="30">30 min</option>
                <option value="45">45 min</option>
                <option value="60">1 hour</option>
              </select>
            </div>
          </div>
        </div>

        <div className="pt-2">
          <label className="block text-xs font-bold text-gray-700 mb-1.5 flex items-center gap-1">
            <Video size={14} className="text-gray-400" /> Video Meeting Provider
          </label>
          <select
            value={provider}
            onChange={e => setProvider(e.target.value as 'teams' | 'google_meet' | 'manual')}
            className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#5b5fc7]/20"
          >
            <option value="manual">Manual / No Link</option>
            {isMsConnected && (
              <option value="teams">Microsoft Teams (via {msAccountEmail})</option>
            )}
            {isGoogleConnected && (
              <option value="google_meet">Google Meet (via {googleAccountEmail})</option>
            )}
          </select>
          {(!isMsConnected && !isGoogleConnected) && (
            <p className="text-[10px] text-gray-400 mt-1">
              Connect Google Workspace or Microsoft Outlook in App Marketplace to auto-generate video call links.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 py-3 bg-[#5b5fc7] text-white rounded-xl text-sm font-bold hover:bg-[#464eb8] transition-colors shadow-sm disabled:opacity-60 mt-4"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <Calendar size={16} />}
          {loading ? 'Scheduling...' : 'Schedule Meeting'}
        </button>
      </form>
    </div>
  );
}
