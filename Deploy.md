™
# ERC-4337 Gas Sponsorship (Meta Transaction) Project Demo - Deploy & Run
Sponsor Wallet address 0xf8a94019ec3Ba797F896750fb19F09E3350f72C0 - 0.5 ETH

## Step 1 
```
npm run preflight
```
## Step 2 Deloy

```
npm run deploy:sepolia
```

## Step 3 Make deposit to Paymester
```
npm run fund:sepolia
```
Fund paymaster (if needed)

## Step 4 Create new wallet
```
npm run customer:new:sepolia
```

## Step 5 Make Token Transfer (100 TUSD)
```
TARGET_ADDRESS='0x630467Ba29A43cC52CF2563E133D2E4DBe6a355E' AMOUNT_TOKENS=100 npm run customer:mint:sepolia
```

## Step 6
```
OWNER_PRIVATE_KEY=<private_key> RECIPIENT_ADDRESS=<receiver> npm run customer:sweep:sepolia
```