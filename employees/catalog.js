export const metrics = [
  {id:"applied",title:"Bids submitted",label:"bids",color:"#cdeb8c",step:1,goals:[1,3,5,10,25,50],xp:10},
  {id:"prep",title:"Bid preparation hours",label:"hours",color:"#a4d8af",step:0.25,inputStep:0.25,goals:[1,5,10,25,50,100],xp:2},
  {id:"awarded",title:"Contracts won",label:"wins",color:"#f0c489",step:1,goals:[1,2,5,10,20,35],xp:30},
  {id:"delivered",title:"Contracts completed",label:"completed",color:"#9dd1c4",step:1,goals:[1,2,5,10,20,35],xp:25},
  {id:"buyers",title:"Repeat buyers",label:"repeat buyers",color:"#c4aff3",step:1,goals:[1,2,3,5,10,20],xp:25},
  {id:"employees",title:"Team size",label:"employees",color:"#e2af9f",step:1,goals:[1,2,3,5,10,20],xp:20},
  {id:"skills",title:"Credentials earned",label:"credentials",color:"#abd4e7",step:1,goals:[1,2,3,5,8,12],xp:15},
  {id:"revenue",title:"Contract revenue",label:"revenue",color:"#a5cf8d",step:1000,money:true,goals:[1000,5000,25000,100000,250000,1000000],xp:1},
  {id:"profit",title:"Contract profit",label:"profit",color:"#edc086",step:1000,money:true,goals:[500,2500,10000,30000,100000,250000],xp:1},
  {id:"score",title:"Personal score",label:"personal points",color:"#c8c9ee",step:5,goals:[5,10,25,50,100,250],xp:0}
];

export const groups = {dinners:"Celebration dinners",schools:"Give to schools",gifts:"Gifts for others",travel:"Trips",cars:"Garage goals",personal:"Personal rewards"};

export const sampleRewards = [
  ["dinner","Celebration dinner","dinners",100,500],
  ["family-dinner","Dinner with the whole family","dinners",250,1500],
  ["table-dinner","Pay for a full table’s dinner","dinners",600,3500],
  ["party-dinner","Pay for a full party’s dinner","dinners",1500,8000],
  ["school-500","Donate $500 to schools","schools",500,5000],
  ["school-5000","Donate $5,000 to schools","schools",5000,50000],
  ["school-10000","Donate $10,000 to schools","schools",10000,100000],
  ["gift-100","Give someone a $100 gift","gifts",100,1000],
  ["gift-500","Give someone a $500 gift","gifts",500,6000],
  ["gift-1000","Give someone a $1,000 gift","gifts",1000,12000],
  ["gift-10000","Give someone a $10,000 gift","gifts",10000,120000],
  ["trip-5000","Cover a $5,000 trip","travel",5000,25000],
  ["trip-10000","Cover a $10,000 trip","travel",10000,75000],
  ["trip-15000","Cover a $15,000 trip","travel",15000,150000],
  ["car-10000","Buy a first project car","cars",10000,40000],
  ["corvette","Buy a Corvette","cars",30000,200000],
  ["dream-car","Buy a performance car","cars",90000,400000],
  ["porsche","Buy a Porsche","cars",250000,1000000],
  ["tool","Upgrade a favorite tool","personal",300,2500],
  ["rolex","Buy a Rolex","personal",10000,225000]
].map(([id,name,group,cost,target]) => ({id,name,group,cost,target,metric:"profit",claimed:false}));

export const pointAwards = [10,20,35,55,80,120];

export const titleRanks = [
  [0,"Greenie"],[40,"Bid Scout"],[100,"Contract Adventurer"],[250,"Quest Captain"],
  [500,"Guild Champion"],[900,"Goldsmith"],[1450,"The Golden Hand"],[2200,"King Midas"]
];

export const shopItems = [
  {id:"coffee",name:"Coffee or bakery treat",points:40,cost:15},
  {id:"lunch",name:"Lunch on the business",points:80,cost:30},
  {id:"movie",name:"Movie night for two",points:150,cost:60},
  {id:"meal",name:"Dinner or grocery gift card",points:225,cost:100},
  {id:"hobby",name:"Hobby or wellness credit",points:400,cost:175},
  {id:"class",name:"Class, workshop, or event tickets",points:650,cost:300},
  {id:"experience",name:"Day out for you and a guest",points:1050,cost:500},
  {id:"getaway",name:"Weekend getaway or dream experience",points:2000,cost:1000}
];

export function pointsFor(counters) {
 return metrics.filter(m => m.id !== 'score').reduce((sum,m) => sum + m.goals.reduce((n,g,i) => n + ((counters[m.id] || 0) >= g ? pointAwards[i] : 0),0),0);
}
