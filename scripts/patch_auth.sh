sed -i '' 's/const \[user, setUser\]   = useState<User | null>(null);/const [user, setUser] = useState<any>({ uid: "AGENT", email: "agent@humefreight.com.au", displayName: "Agent Test" });/' src/contexts/AuthContext.tsx
sed -i '' 's/const \[loading, setLoading\] = useState(true);/const [loading, setLoading] = useState(false);/' src/contexts/AuthContext.tsx
sed -i '' 's/const unsub = onAuthStateChanged/return; const unsub = onAuthStateChanged/' src/contexts/AuthContext.tsx
