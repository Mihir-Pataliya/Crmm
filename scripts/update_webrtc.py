import os

new_code = """import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Mic, MicOff, Phone, PhoneOff, Video } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface WebRTCCallProps {
  currentUser: { uid: string; displayName?: string };
  targetUser: { id: string; displayName?: string };
  isInitiator: boolean;
  isVideo: boolean;
  onEndCall: () => void;
}

export default function WebRTCCall({ currentUser, targetUser, isInitiator, isVideo, onEndCall }: WebRTCCallProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(isVideo);
  const [connectionState, setConnectionState] = useState<string>(isInitiator ? 'Calling...' : 'Connecting...');
  
  // Audio elements
  const ringtoneRef = useRef<HTMLAudioElement | null>(null);
  
  // WebRTC Queues to prevent race conditions
  const iceCandidateQueue = useRef<RTCIceCandidateInit[]>([]);
  const hasRemoteDescription = useRef(false);

  useEffect(() => {
    // Setup Ringtone
    if (isInitiator) {
      ringtoneRef.current = new Audio('https://assets.mixkit.co/active_storage/sfx/1359/1359-preview.mp3');
      ringtoneRef.current.loop = true;
      ringtoneRef.current.play().catch(console.error);
    }

    const initWebRTC = async () => {
      try {
        // 1. Get Local Media
        const stream = await navigator.mediaDevices.getUserMedia({
          video: isVideo ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
          audio: true
        });
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }

        // 2. Setup Peer Connection
        const pc = new RTCPeerConnection({
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
          ]
        });
        peerConnectionRef.current = pc;

        // Add local tracks to PC
        stream.getTracks().forEach(track => pc.addTrack(track, stream));

        // Listen for remote tracks
        pc.ontrack = (event) => {
          if (remoteVideoRef.current && event.streams[0]) {
            remoteVideoRef.current.srcObject = event.streams[0];
            setConnectionState('Connected');
            if (ringtoneRef.current) {
              ringtoneRef.current.pause();
              ringtoneRef.current.currentTime = 0;
            }
          }
        };

        // 3. Setup Signaling via Supabase `team_messages`
        let localOfferCache: RTCSessionDescriptionInit | null = null;
        
        const sendSignal = async (signalType: string, payload: any) => {
          try {
            await supabase.from('team_messages').insert({
              sender_id: currentUser.uid,
              receiver_id: targetUser.id,
              type: 'webrtc_signal',
              text: JSON.stringify({ type: signalType, ...payload }),
              status: 'sent'
            });
          } catch(e) {
            console.error('Failed to send signal', e);
          }
        };

        // --- Handle ICE Candidates ---
        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendSignal('ice-candidate', { candidate: event.candidate.toJSON() });
          }
        };

        const processIceQueue = async () => {
          while (iceCandidateQueue.current.length > 0) {
            const candidate = iceCandidateQueue.current.shift();
            if (candidate) {
              try {
                await pc.addIceCandidate(new RTCIceCandidate(candidate));
              } catch (e) {
                console.error('Error adding queued ICE candidate', e);
              }
            }
          }
        };

        // --- Handle Signaling Events ---
        
        const channel = supabase.channel('webrtc_signaling_room')
          .on('postgres_changes', { 
            event: 'INSERT', 
            schema: 'public', 
            table: 'team_messages',
            filter: `receiver_id=eq.${currentUser.uid}`
          }, async (payload) => {
            const msg = payload.new as any;
            if (msg.type !== 'webrtc_signal') return;
            if (msg.sender_id !== targetUser.id) return;
            
            try {
              const data = JSON.parse(msg.text);
              
              if (data.type === 'end-call') {
                 handleEndCall(false);
                 return;
              }
              
              if (data.type === 'request_offer') {
                if (isInitiator && localOfferCache) {
                  sendSignal('offer', { offer: localOfferCache });
                }
              }
              
              if (data.type === 'offer' && !isInitiator) {
                if (pc.signalingState !== 'stable') return; // already answering
                await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
                hasRemoteDescription.current = true;
                processIceQueue();
                
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                sendSignal('answer', { answer });
              }
              
              if (data.type === 'answer' && isInitiator) {
                if (pc.signalingState === 'stable') return; // already answered
                await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
                hasRemoteDescription.current = true;
                processIceQueue();
                setConnectionState('Connecting...');
              }
              
              if (data.type === 'ice-candidate') {
                if (hasRemoteDescription.current) {
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
                  } catch (e) {
                    console.error('Error adding ICE candidate', e);
                  }
                } else {
                  // Queue it until remote description is set!
                  iceCandidateQueue.current.push(data.candidate);
                }
              }
            } catch (e) {
               console.error('Error parsing webrtc_signal', e);
            }
          });
          
        channelRef.current = channel;

        // --- Connect to Channel ---
        await channel.subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            if (isInitiator) {
              // Create Offer
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              localOfferCache = offer;
              sendSignal('offer', { offer });
            } else {
              // Tell the initiator we are mounted and ready to receive the offer
              sendSignal('request_offer', {});
            }
          }
        });

      } catch (err) {
        console.error('WebRTC Error:', err);
        setConnectionState('Failed to access camera/mic');
      }
    };

    initWebRTC();

    return () => {
      handleEndCall(false);
    };
  }, []);

  const handleEndCall = async (notifyRemote = true) => {
    if (ringtoneRef.current) {
      ringtoneRef.current.pause();
      ringtoneRef.current.currentTime = 0;
    }
    
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => track.stop());
    }
    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
    }
    
    if (notifyRemote) {
      try {
        await supabase.from('team_messages').insert({
          sender_id: currentUser.uid,
          receiver_id: targetUser.id,
          type: 'webrtc_signal',
          text: JSON.stringify({ type: 'end-call' }),
          status: 'sent'
        });
      } catch (e) {}
    }
    
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }
    
    onEndCall();
  };

  const toggleMic = () => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !micOn;
        setMicOn(!micOn);
      }
    }
  };

  const toggleCamera = () => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !cameraOn;
        setCameraOn(!cameraOn);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-slate-950 flex flex-col animate-in fade-in duration-300">
      {/* Remote Video (Full Screen) */}
      <div className="flex-1 relative bg-black flex items-center justify-center">
        {isVideo ? (
          <video 
            ref={remoteVideoRef} 
            autoPlay 
            playsInline 
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-40 h-40 rounded-full bg-slate-800 flex items-center justify-center border-4 border-slate-700 shadow-2xl animate-pulse">
            <span className="text-5xl font-bold text-slate-300">
              {(targetUser.displayName || targetUser.id).charAt(0).toUpperCase()}
            </span>
          </div>
        )}
        
        {/* Status Overlay */}
        {connectionState !== 'Connected' && (
          <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center">
            <div className="w-24 h-24 rounded-full bg-indigo-500/20 flex items-center justify-center mb-6 animate-pulse">
               <Phone size={40} className="text-indigo-400" />
            </div>
            <h2 className="text-3xl font-bold text-white mb-2">{targetUser.displayName || 'Teammate'}</h2>
            <p className="text-indigo-300 tracking-widest uppercase text-sm font-semibold">{connectionState}</p>
          </div>
        )}

        {/* Local Video (PiP) */}
        {isVideo && (
          <div className="absolute top-6 right-6 w-48 h-72 bg-slate-900 rounded-2xl overflow-hidden border-2 border-white/10 shadow-2xl z-20">
            <video 
              ref={localVideoRef} 
              autoPlay 
              playsInline 
              muted 
              className="w-full h-full object-cover mirror"
              style={{ transform: 'scaleX(-1)' }}
            />
          </div>
        )}
      </div>

      {/* Controls Bar */}
      <div className="h-28 bg-gradient-to-t from-black to-black/0 flex items-center justify-center gap-6 px-8 absolute bottom-0 w-full z-20 pb-6">
        <button 
          onClick={toggleMic}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition-all ${
            micOn ? 'bg-white/10 hover:bg-white/20 text-white backdrop-blur-md' : 'bg-red-500/90 hover:bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)]'
          }`}
        >
          {micOn ? <Mic size={24} /> : <MicOff size={24} />}
        </button>

        <button 
          onClick={() => handleEndCall(true)}
          className="w-16 h-16 rounded-full bg-red-500 hover:bg-red-600 flex items-center justify-center text-white shadow-[0_0_20px_rgba(239,68,68,0.4)] transition-all hover:scale-105"
        >
          <PhoneOff size={28} />
        </button>

        {isVideo && (
          <button 
            onClick={toggleCamera}
            className={`w-14 h-14 rounded-full flex items-center justify-center transition-all ${
              cameraOn ? 'bg-white/10 hover:bg-white/20 text-white backdrop-blur-md' : 'bg-red-500/90 hover:bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)]'
            }`}
          >
            {cameraOn ? <Camera size={24} /> : <CameraOff size={24} />}
          </button>
        )}
      </div>
    </div>
  );
}
"""

with open('src/components/WebRTCCall.tsx', 'w') as f:
    f.write(new_code)
