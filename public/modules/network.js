export class NetworkManager {
    constructor() {
        this.socket = null;
        this.isConnected = false;
        this.sessionId = 'user_' + Math.random().toString(36).substr(2, 8);
        this.onMessage = null;
        this.onStatusChange = null;
    }

    init(onMessage, onStatusChange) {
        this.onMessage = onMessage;
        this.onStatusChange = onStatusChange;
        this.connectToServer();
    }

    connectToServer() {
        if (this.onStatusChange) this.onStatusChange('connecting', 'Connecting...');
        const scheme = (location.protocol === 'https:') ? 'wss' : 'ws';
        const host = location.host || 'localhost';

        const candidates = [
            `wss://framedproxy.lab101.be/`,
            'ws://localhost:6006',
            'ws://localhost:3001',
            'ws://localhost:8080'
        ];

        // Only add same-origin URLs if we have a proper host
        if (location.host && location.host !== '') {
            candidates.unshift(`${scheme}://${host}/ws`);
            candidates.unshift(`${scheme}://${host}/`);
        }

        this.tryConnectSequential(candidates, 0);
    }

    tryConnectSequential(list, idx) {
        if (idx >= list.length) {
            this.simulateOfflineMode();
            return;
        }

        const url = list[idx];
        let ws;
        try {
            ws = new WebSocket(url);
        } catch (err) {
            console.warn('WebSocket construct failed for', url, err);
            return this.tryConnectSequential(list, idx + 1);
        }

        let opened = false;
        const openTimeout = setTimeout(() => {
            if (!opened) {
                try { ws.close(); } catch (e) { }
                this.tryConnectSequential(list, idx + 1);
            }
        }, 3000);

        ws.onopen = () => {
            opened = true;
            clearTimeout(openTimeout);
            this.socket = ws;
            this.isConnected = true;
            if (this.onStatusChange) this.onStatusChange('connected', 'Connected');

            // We need current currentFrame from the main app to send 'join'
            // For now, we can ask for it or let the main app send 'join' strictly after init?
            // Actually, the original code sent 'join' immediately on open.
            // "sendMessage({ type: 'join', sessionId, frame: currentFrame });"
            // We might want to expose a "onConnect" callback or just let the main app handle "connected" state change.
            // But 'currentFrame' is internal to script.js.
            // Let's defer the 'join' message?
            // Or just trigger a callback "onConnected" that script.js uses to send join.
        };

        ws.onmessage = (evt) => {
            try {
                const data = JSON.parse(evt.data);
                if (this.onMessage) this.onMessage(data);
            } catch (e) {
                console.warn('Invalid WS message', e);
            }
        };

        ws.onclose = () => {
            this.isConnected = false;
            if (this.onStatusChange) this.onStatusChange('disconnected', 'Disconnected');
            setTimeout(() => this.connectToServer(), 2000);
        };

        ws.onerror = (err) => {
            if (!opened) {
                clearTimeout(openTimeout);
                this.tryConnectSequential(list, idx + 1);
            } else {
                console.warn('Socket error', err);
            }
        };
    }

    simulateOfflineMode() {
        this.isConnected = false;
        if (this.onStatusChange) this.onStatusChange('disconnected', 'Offline');
    }

    send(obj) {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify(obj));
        }
    }
}

export const network = new NetworkManager();
