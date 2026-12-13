"""Offline evaluation on the labeled credit card dataset, no data bundled."""
import sys, json, hashlib
from pathlib import Path
import pandas as pd
import sklearn
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix, average_precision_score

def metrics(y, scores, threshold):
    tn,fp,fn,tp = map(int,confusion_matrix(y,scores>=threshold,labels=[0,1]).ravel())
    return dict(tn=tn,fp=fp,fn=fn,tp=tp,precision=tp/max(1,tp+fp),recall=tp/max(1,tp+fn),
                f1=2*tp/max(1,2*tp+fp+fn),fpr=fp/max(1,tn+fp),average_precision=float(average_precision_score(y,scores)))
def main(path):
    df=pd.read_csv(path).sort_values("Time",kind="stable")
    split=df.Time.iloc[int(.8*len(df))]
    train=df[df.Time<split]
    test=df[df.Time>=split]
    features=["V"+str(i) for i in range(1,29)]+["Amount"]
    model=make_pipeline(StandardScaler(),LogisticRegression(max_iter=500,random_state=42))
    model.fit(train[features],train.Class)
    scores=model.predict_proba(test[features])[:,1]
    print(json.dumps(dict(sha256=hashlib.sha256(Path(path).read_bytes()).hexdigest(),
      sklearn=sklearn.__version__,train=len(train),test=len(test),time_boundary=int(split),
      logistic_at_05=metrics(test.Class,scores,.5),amount_at_500=metrics(test.Class,test.Amount,500)),indent=2))
if __name__=="__main__":
    main(sys.argv[1])
