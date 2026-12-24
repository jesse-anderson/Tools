# Reproduce Mathai 2017 DIAAS from its own Tables 1, 4 and the FAO patterns.
CP = dict(WPI=85.23, WPC=78.01, MPC=67.93, SMP=34.65, PPC=54.46, SPI=92.66, SoyaFlour=52.29, Wheat=11.67)
# Table 1, g AA per 100 g as-fed
AA = {
 'His': dict(WPI=1.71,WPC=1.72,MPC=2.04,SMP=1.07,PPC=1.43,SPI=2.41,SoyaFlour=1.43,Wheat=0.30),
 'Ile': dict(WPI=5.95,WPC=4.94,MPC=3.61,SMP=1.80,PPC=2.31,SPI=4.38,SoyaFlour=2.35,Wheat=0.39),
 'Leu': dict(WPI=9.91,WPC=9.27,MPC=6.91,SMP=3.47,PPC=4.04,SPI=7.38,SoyaFlour=4.00,Wheat=0.78),
 'Lys': dict(WPI=8.64,WPC=7.83,MPC=5.50,SMP=2.90,PPC=4.11,SPI=5.69,SoyaFlour=3.30,Wheat=0.39),
 'Met': dict(WPI=1.94,WPC=1.77,MPC=1.83,SMP=0.83,PPC=0.49,SPI=1.18,SoyaFlour=0.73,Wheat=0.21),
 'Cys': dict(WPI=2.14,WPC=1.91,MPC=0.46,SMP=0.26,PPC=0.63,SPI=1.06,SoyaFlour=0.72,Wheat=0.25),
 'Phe': dict(WPI=2.85,WPC=2.87,MPC=3.42,SMP=1.70,PPC=2.70,SPI=4.86,SoyaFlour=2.60,Wheat=0.52),
 'Tyr': dict(WPI=2.60,WPC=2.55,MPC=3.42,SMP=1.61,PPC=1.79,SPI=3.31,SoyaFlour=1.82,Wheat=0.24),
 'Thr': dict(WPI=6.58,WPC=5.39,MPC=3.02,SMP=1.50,PPC=1.95,SPI=3.35,SoyaFlour=2.00,Wheat=0.34),
 'Trp': dict(WPI=1.83,WPC=1.57,MPC=1.01,SMP=0.54,PPC=0.48,SPI=1.30,SoyaFlour=0.79,Wheat=0.12),
 'Val': dict(WPI=5.29,WPC=4.83,MPC=4.43,SMP=2.27,PPC=2.61,SPI=4.42,SoyaFlour=2.53,Wheat=0.52),
}
# Table 4, SID %
SID = {
 'His': dict(WPI=100,WPC=97,MPC=99,SMP=94,PPC=95,SPI=97,SoyaFlour=92,Wheat=85),
 'Ile': dict(WPI=98,WPC=97,MPC=93,SMP=89,PPC=91,SPI=95,SoyaFlour=92,Wheat=86),
 'Leu': dict(WPI=99,WPC=98,MPC=98,SMP=94,PPC=92,SPI=95,SoyaFlour=91,Wheat=86),
 'Lys': dict(WPI=98,WPC=96,MPC=96,SMP=95,PPC=96,SPI=97,SoyaFlour=93,Wheat=77),
 'Met': dict(WPI=98,WPC=97,MPC=97,SMP=96,PPC=90,SPI=96,SoyaFlour=93,Wheat=88),
 'Cys': dict(WPI=98,WPC=95,MPC=85,SMP=73,PPC=75,SPI=91,SoyaFlour=81,Wheat=86),
 'Phe': dict(WPI=98,WPC=96,MPC=97,SMP=94,PPC=92,SPI=96,SoyaFlour=92,Wheat=87),
 'Tyr': dict(WPI=99,WPC=96,MPC=98,SMP=95,PPC=93,SPI=96,SoyaFlour=93,Wheat=90),
 'Thr': dict(WPI=94,WPC=91,MPC=93,SMP=82,PPC=88,SPI=92,SoyaFlour=87,Wheat=80),
 'Trp': dict(WPI=100,WPC=98,MPC=97,SMP=91,PPC=87,SPI=96,SoyaFlour=92,Wheat=74),
 'Val': dict(WPI=97,WPC=95,MPC=94,SMP=90,PPC=89,SPI=94,SoyaFlour=91,Wheat=83),
}
PATTERNS = {
 'infant':   dict(His=21,Ile=55,Leu=96,Lys=69,SAA=33,AAA=94,Thr=44,Trp=17,Val=55),
 'child':    dict(His=20,Ile=32,Leu=66,Lys=57,SAA=27,AAA=52,Thr=31,Trp=8.5,Val=43),
 'adult3plus':dict(His=16,Ile=30,Leu=61,Lys=48,SAA=23,AAA=41,Thr=25,Trp=6.6,Val=40),
}
# Mathai published, Table 7 (infant, 3y+) and Table 6 DIAAS column (child)
PUB = {
 'infant':    dict(WPI=(67,'AAA'),WPC=(71,'AAA'),MPC=(85,'Trp'),SMP=(81,'Thr'),PPC=(45,'Trp'),SPI=(68,'SAA'),SoyaFlour=(73,'Leu'),Wheat=(37,'Lys')),
 'adult3plus':dict(WPI=(125,'His'),WPC=(133,'His'),MPC=(141,'SAA'),SMP=(123,'SAA'),PPC=(73,'SAA'),SPI=(98,'SAA'),SoyaFlour=(105,'SAA'),Wheat=(54,'Lys')),
 'child':     dict(WPI=(100,'His'),WPC=(107,'His'),MPC=(120,'SAA'),SMP=(105,'SAA'),PPC=(62,'SAA'),SPI=(84,'SAA'),SoyaFlour=(89,'SAA'),Wheat=(45,'Lys')),
}
def digestible_mg_per_g_protein(food):
    out={}
    for aa in AA:
        out[aa]=AA[aa][food]*SID[aa][food]/100.0/CP[food]*1000.0
    out['SAA']=out['Met']+out['Cys']
    out['AAA']=out['Phe']+out['Tyr']
    return out
for pname,pat in PATTERNS.items():
    print('==',pname)
    for food in CP:
        d=digestible_mg_per_g_protein(food)
        ratios={aa:d[aa]/pat[aa] for aa in pat}
        lim=min(ratios,key=ratios.get)
        val=ratios[lim]*100
        pub,publim=PUB[pname][food]
        flag='' if (abs(val-pub)<=1.0 and lim==publim) else '   <-- MISMATCH'
        print(f'  {food:10s} calc {val:6.1f} ({lim:3s})   pub {pub:5.0f} ({publim}){flag}')
