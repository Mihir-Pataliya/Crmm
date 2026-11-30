import {  getFirestore, collection, getDocs, addDoc, deleteDoc, doc  } from 'firebase/firestore';
import fs from 'fs';
import path from 'path';
import firebaseClient from './firebaseClient.cjs';
const { db } = firebaseClient;

async function run() {
  try {
    console.log('Wiping existing profit_ledger...');
    const oldSnap = await getDocs(collection(db, 'profit_ledger'));
    let deletedCount = 0;
    for (const d of oldSnap.docs) {
      await deleteDoc(doc(db, 'profit_ledger', d.id));
      deletedCount++;
    }
    console.log(`Deleted ${deletedCount} old records.`);

    // Users are not fetched to avoid permission errors. We will just use the agent name directly as ID.
    const users = [];
    
    const dirPath = '/Users/ankur/Downloads/gen:ds/profits';
    const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.csv'));
    
    let successCount = 0;
    
    for (const file of files) {
      const agentNameFromFile = file.replace('_Profit.csv', '');
      console.log(`Processing file for agent: ${agentNameFromFile}`);
      
      const content = fs.readFileSync(path.join(dirPath, file), 'utf-8');
      const lines = content.split('\n');
      
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const cols = line.split(',');
        // Format: Sales,Book,Cx price (Sum),Frieght  (Sum)
        // e.g. Aldo,8/21/25 12:00 AM,99.0,51.0
        
        if (cols[0] && cols[0].includes('Total')) continue; // Skip total rows if they exist
        
        const dateStr = cols[1] ? cols[1].trim() : '';
        const cxPrice = parseFloat(cols[2]);
        const freight = parseFloat(cols[3]);
        
        if (isNaN(cxPrice) || isNaN(freight)) continue;
        
        // Ensure accurate ISO date parsing for the grid without timezone shifts
        function formatLocalDate(s) {
          if (!s) return new Date().toISOString().split('T')[0];
          const parts = s.split(/\s+/)[0].split('/');
          if (parts.length === 3) {
            const m = parts[0].padStart(2, '0');
            const d = parts[1].padStart(2, '0');
            let y = parts[2];
            if (y.length === 2) {
              y = '20' + y;
            }
            return `${y}-${m}-${d}`;
          }
          return s;
        }
        
        const formattedDate = formatLocalDate(dateStr);
        const netProfit = cxPrice - freight;
        
        const match = users.find(u => u.name && u.name.toLowerCase().includes(agentNameFromFile.toLowerCase()));
        
        const dataToSave = {
          agentId: match ? match.uid : agentNameFromFile,
          agentName: match ? match.name : agentNameFromFile,
          date: formattedDate,
          customerPrice: cxPrice,
          freightCost: freight,
          netProfit: netProfit,
          notes: 'Imported from direct 4-agent CSVs',
          createdAt: new Date().toISOString(),
          createdBy: 'system_migration'
        };
        
        await addDoc(collection(db, 'profit_ledger'), dataToSave);
        successCount++;
      }
    }
    
    console.log(`Successfully imported ${successCount} records exactly matching the 4 agent files.`);
    process.exit(0);
    
  } catch (err) {
    console.error('Error during import:', err);
    process.exit(1);
  }
}

run();
