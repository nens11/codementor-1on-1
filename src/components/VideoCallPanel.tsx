import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneCall, PhoneOff, Video, VideoOff } from 'lucide-react';
import type { Socket } from 'socket.io-client';

interface VideoCallPanelProps {
  sessionId: string;
  socket: Socket | null;
  disabled: boolean;
  localName: string;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function VideoCallPanel({
  sessionId,
  socket,
  disabled,
  localName,
}: VideoCallPanelProps) {
  const [inCall, setInCall] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [remotePeerName, setRemotePeerName] = useState<string | null>(null);
  const [remoteMedia, setRemoteMedia] = useState({ micEnabled: true, camEnabled: true });
  const [callError, setCallError] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const inCallRef = useRef(false);

  const cleanupPeerOnly = useCallback(() => {
    if (peerRef.current) {
      peerRef.current.onicecandidate = null;
      peerRef.current.ontrack = null;
      peerRef.current.onconnectionstatechange = null;
      peerRef.current.close();
      peerRef.current = null;
    }
    pendingCandidatesRef.current = [];
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    setRemoteConnected(false);
    setRemotePeerName(null);
  }, []);

  const stopCall = useCallback(
    (notifyPeer = true) => {
      if (notifyPeer && socket && inCallRef.current) {
        socket.emit('webrtc:leave', { sessionId });
      }
      cleanupPeerOnly();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
        localStreamRef.current = null;
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      inCallRef.current = false;
      setInCall(false);
      setConnecting(false);
      setMicEnabled(true);
      setCamEnabled(true);
    },
    [cleanupPeerOnly, sessionId, socket],
  );

  const ensurePeerConnection = useCallback(() => {
    if (peerRef.current) return peerRef.current;

    const pc = new RTCPeerConnection(RTC_CONFIG);

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('webrtc:ice-candidate', {
          sessionId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream && remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = stream;
        setRemoteConnected(true);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setRemoteConnected(true);
      } else if (
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'failed' ||
        pc.connectionState === 'closed'
      ) {
        setRemoteConnected(false);
      }
    };

    peerRef.current = pc;
    return pc;
  }, [sessionId, socket]);

  const flushPendingCandidates = useCallback(async (pc: RTCPeerConnection) => {
    while (pendingCandidatesRef.current.length > 0) {
      const candidate = pendingCandidatesRef.current.shift();
      if (candidate) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (err) {
          console.error('Failed to add buffered ICE candidate:', err);
        }
      }
    }
  }, []);

  const startCall = async () => {
    if (disabled || !socket) return;
    setCallError(null);
    setConnecting(true);

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera and microphone access is not supported in this browser.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 } },
        audio: true,
      });

      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      inCallRef.current = true;
      setInCall(true);
      setMicEnabled(true);
      setCamEnabled(true);

      socket.emit('webrtc:ready', { sessionId });
      socket.emit('webrtc:media-state', { sessionId, micEnabled: true, camEnabled: true });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not access camera or microphone. Check browser permissions.';
      setCallError(msg);
      stopCall(false);
    } finally {
      setConnecting(false);
    }
  };

  const toggleMic = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micEnabled;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    setMicEnabled(next);
    socket?.emit('webrtc:media-state', { sessionId, micEnabled: next, camEnabled });
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !camEnabled;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setCamEnabled(next);
    socket?.emit('webrtc:media-state', { sessionId, micEnabled, camEnabled: next });
  };

  useEffect(() => {
    if (!socket) return;

    const handlePeerReady = async (payload: { peerName?: string }) => {
      if (!inCallRef.current) return;
      try {
        cleanupPeerOnly();
        setRemotePeerName(payload.peerName ?? 'Participant');
        const pc = ensurePeerConnection();
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc:offer', { sessionId, sdp: pc.localDescription });
      } catch (err) {
        console.error('WebRTC offer creation failed:', err);
      }
    };

    const handleOffer = async (payload: { sdp: RTCSessionDescriptionInit; peerName?: string }) => {
      if (!inCallRef.current) return;
      try {
        cleanupPeerOnly();
        setRemotePeerName(payload.peerName ?? 'Participant');
        const pc = ensurePeerConnection();
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingCandidates(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc:answer', { sessionId, sdp: pc.localDescription });
      } catch (err) {
        console.error('WebRTC offer handling failed:', err);
      }
    };

    const handleAnswer = async (payload: { sdp: RTCSessionDescriptionInit; peerName?: string }) => {
      const pc = peerRef.current;
      if (!pc) return;
      try {
        setRemotePeerName(payload.peerName ?? 'Participant');
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingCandidates(pc);
      } catch (err) {
        console.error('WebRTC answer handling failed:', err);
      }
    };

    const handleIceCandidate = async (payload: { candidate: RTCIceCandidateInit }) => {
      const pc = peerRef.current;
      if (!pc || !pc.remoteDescription) {
        pendingCandidatesRef.current.push(payload.candidate);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch (err) {
        console.error('WebRTC ICE candidate error:', err);
      }
    };

    const handleMediaState = (payload: { micEnabled: boolean; camEnabled: boolean }) => {
      setRemoteMedia({
        micEnabled: payload.micEnabled,
        camEnabled: payload.camEnabled,
      });
    };

    const handlePeerLeft = () => {
      cleanupPeerOnly();
    };

    socket.on('webrtc:peer-ready', handlePeerReady);
    socket.on('webrtc:offer', handleOffer);
    socket.on('webrtc:answer', handleAnswer);
    socket.on('webrtc:ice-candidate', handleIceCandidate);
    socket.on('webrtc:media-state', handleMediaState);
    socket.on('webrtc:peer-left', handlePeerLeft);

    return () => {
      socket.off('webrtc:peer-ready', handlePeerReady);
      socket.off('webrtc:offer', handleOffer);
      socket.off('webrtc:answer', handleAnswer);
      socket.off('webrtc:ice-candidate', handleIceCandidate);
      socket.off('webrtc:media-state', handleMediaState);
      socket.off('webrtc:peer-left', handlePeerLeft);
    };
  }, [cleanupPeerOnly, ensurePeerConnection, flushPendingCandidates, sessionId, socket]);

  useEffect(() => {
    if (disabled && inCallRef.current) {
      stopCall(false);
    }
  }, [disabled, stopCall]);

  useEffect(() => {
    return () => {
      stopCall(true);
    };
  }, [stopCall]);

  useEffect(() => {
    if (inCall && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [inCall]);

  return (
    <div className="bg-white dark:bg-[#111827] flex flex-col shrink-0">
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          1-on-1 Video Call
        </h2>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {inCall ? (remoteConnected ? 'Connected' : 'Waiting for peer') : 'Off'}
        </span>
      </div>

      <div className="p-3 space-y-2.5">
        <div className="relative aspect-video w-full rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={`w-full h-full object-cover ${remoteConnected ? 'block' : 'hidden'}`}
          />

          {!remoteConnected && (
            <div className="w-full h-full flex flex-col items-center justify-center px-4 text-center">
              <Video className="w-6 h-6 text-slate-400 dark:text-slate-600 mb-2" />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {inCall
                  ? 'Camera active. Waiting for the other participant to join video.'
                  : 'Join the 1-on-1 WebRTC video call to talk while coding.'}
              </p>
            </div>
          )}

          {remoteConnected && (
            <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/70 text-[11px] text-slate-100 flex items-center gap-1.5">
              <span>{remotePeerName ?? 'Participant'}</span>
              {!remoteMedia.micEnabled && <MicOff className="w-3 h-3 text-red-400" />}
            </div>
          )}

          {inCall && (
            <div className="absolute bottom-2 right-2 w-24 aspect-video rounded-md overflow-hidden border border-slate-300 dark:border-slate-700 bg-slate-900">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${camEnabled ? 'block' : 'hidden'}`}
              />
              {!camEnabled && (
                <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">
                  Cam off
                </div>
              )}
              <div className="absolute bottom-0.5 left-1 text-[9px] text-white/90 drop-shadow">
                {localName.split(' ')[0]}
              </div>
            </div>
          )}
        </div>

        {callError && (
          <p className="text-xs text-red-600 dark:text-red-400 leading-snug">{callError}</p>
        )}

        <div className="flex items-center justify-between gap-2">
          {!inCall ? (
            <button
              type="button"
              onClick={startCall}
              disabled={disabled || connecting}
              className="w-full py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              {connecting ? 'Starting Camera...' : 'Join Video Call'}
            </button>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMic}
                  className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                    micEnabled
                      ? 'bg-slate-50 dark:bg-[#0B0F17] border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-600'
                      : 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                  }`}
                  aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
                >
                  {micEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                  {micEnabled ? 'Mic On' : 'Muted'}
                </button>

                <button
                  type="button"
                  onClick={toggleCamera}
                  className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                    camEnabled
                      ? 'bg-slate-50 dark:bg-[#0B0F17] border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-600'
                      : 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                  }`}
                  aria-label={camEnabled ? 'Turn off camera' : 'Turn on camera'}
                >
                  {camEnabled ? (
                    <Video className="w-3.5 h-3.5" />
                  ) : (
                    <VideoOff className="w-3.5 h-3.5" />
                  )}
                  {camEnabled ? 'Cam On' : 'Cam Off'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => stopCall(true)}
                className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                aria-label="Leave video call"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                Leave
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
